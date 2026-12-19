import { t } from "./i18n";
import { parseTeamBackup, TEAM_BACKUP_CONTENTS } from "../../shared/team-backup";
import { PACKAGE_VERSION, parsePackageDocument, type PackageDocument, type PackageRoutineSchedule } from "../../shared/package-format";
import { strictYamlParse } from "../../shared/strict-parse";

export interface ImportReceipt {
  receiptId: string;
  planDigest: string;
  expiresAt: number;
}

export interface ImportDestinationSummary {
  mode: "add" | "project";
  cwd: string | null;
  room: string | null;
  visibility: string;
}

export interface ServerImportReviewPreview {
  receiptId: string;
  planDigest: string;
  expiresAt: number;
  sourceKind: "file" | "github" | "org" | "backup" | "manifest" | "registry";
  format: string;
  provenance: {
    trust: "file" | "org";
    assurance: "local" | "source-only" | "org-verified" | "unsigned-registry-verified";
    sourceLabel: string;
    sha256?: string;
    github?: { owner: string; repo: string; ref: string; commit: string; path: string };
    registry?: { repository: string; commit: string; slug: string; release: string; sha256: string; assurance: "unsigned-registry-verified" };
    org?: {
      organizationId: string;
      organizationName: string;
      packageId: string;
      ref: string;
      release: string;
      sha256: string;
      publisher: { organizationId: string; slug: string; name: string };
    };
  };
  destination: ImportDestinationSummary & {
    requested?: ImportDestinationSummary;
    effective?: ImportDestinationSummary;
  };
  scopeDefaults: {
    protectedImport: string;
    approvalDefault: string;
    autoApprove?: boolean;
    toolGrantsEmpty?: boolean;
    capabilitiesDisabled?: boolean;
    skillsEnabledAfterInstall?: false;
    routinesEnabledAfterInstall: false;
    trustAuthority: string;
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
    bots: Array<{ key: string; name: string; title: string; description: string; soul?: string; appearance?: { color: string; mascotBody?: string; mascotExpression?: string }; skills: string[]; playbooks: string[]; starterMemoryCount: number }>;
    skills: Array<{ name: string; description: string; instructions: string; source: string; warnings: string[] }>;
    offeredSkills?: string[];
    playbooks: Array<{ key: string; name: string; summary: string; triggers: string[]; instructions: string }>;
    rooms: Array<{ key: string; name: string; members: string[]; bulletin?: string; responder: string }>;
    routines: Array<{ key: string; name: string; agent: string; room?: string; runOn: "komabot" | "koma" | "koma" | "cloud"; scheduleSummary: string; schedule?: PackageRoutineSchedule; prompt: string; enabledAfterInstall: false; durationMinutes?: number; timeoutMinutes?: number; overlap?: "skip" | "queue"; continuity?: boolean; runOnStartup?: boolean }>;
    presets: Array<{ key: string; name: string; description?: string; soul?: string }>;
    connections: Array<{ key: string; label: string; reason: string; transport: "http" | "sse"; url: string; headerNames: string[] }>;
    requirements: Array<{ slug: string; label: string; reason: string; optional?: boolean }>;
    requirementCapabilities?: string[];
    requirementPlatforms?: string[];
  };
  requiredEffects: string[];
  withheldEffects: Array<{ item: string; reason: string }>;
}

export interface PendingTeamImport {
  manifest: unknown;
  kind: "team" | "package" | "backup";
  name: string;
  description: string;
  members: Array<{ name: string; title: string }>;
  chiefOfStaff?: string;
  rooms: number;
  playbooks: number;
  routines: number;
  apps: Array<{ label: string; optional: boolean }>;
  skills?: string[];
  conversations?: number;
  archivedBots?: number;
  warnings?: string[];
  version?: number;
  teamName?: string;
  brief?: string;
  pictures?: Array<string | null>;
  offeredSkills?: string[];
  connections?: Array<{ label: string; url: string; values: number }>;
  notes?: number;
  presets?: string[];
  library?: boolean;
  receipt?: ImportReceipt;
  serverPreview?: ServerImportReviewPreview;
}

/** Client-side preview only; the server remains the trust boundary. */
export function teamImportPreview(manifest: unknown): PendingTeamImport {
  if (typeof manifest === "string") manifest = markdownPackage(manifest);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error(t("teamImport.noTeam"));
  }
  const root = manifest as Record<string, unknown>;
  if (root.format === "komabot.backup") {
    const backup = parseTeamBackup(manifest);
    return {
      manifest: backup, kind: "backup", name: backup.name, description: TEAM_BACKUP_CONTENTS,
      members: backup.bots.map((bot) => ({ name: bot.name, title: bot.title })),
      rooms: backup.groups.length, playbooks: backup.bots.reduce((total, bot) => total + bot.playbooks.length, 0),
      routines: backup.routines.length, apps: [],
      conversations: [...backup.bots, ...backup.groups].reduce((total, owner) => total + owner.tasks.length, 0),
      archivedBots: backup.bots.filter((bot) => bot.hidden).length,
      warnings: backup.warnings,
    };
  }
  if (root.format === "komabot.package") return packagePreview(root, manifest);
  if (root.format !== "komabot.team") throw new Error(t("teamImport.unknownFormat"));
  if (root.version !== 1 && root.version !== 2) throw new Error(t("teamImport.teamVersion", { version: String(root.version) }));
  if (!root.team || typeof root.team !== "object" || Array.isArray(root.team)) {
    throw new Error(t("teamImport.teamMissing"));
  }
  const team = root.team as Record<string, unknown>;
  if (typeof team.name !== "string" || !team.name.trim()) throw new Error(t("teamImport.teamNoName"));
  if (!Array.isArray(team.members) || team.members.length === 0) throw new Error(t("teamImport.teamNoMembers"));
  if (team.members.length > 200) throw new Error(t("teamImport.teamTooMany"));
  const members = team.members.map((member, index) => {
    if (!member || typeof member !== "object" || Array.isArray(member)) {
      throw new Error(t("teamImport.memberInvalid", { number: index + 1 }));
    }
    const value = member as Record<string, unknown>;
    if (typeof value.name !== "string" || !value.name.trim()) {
      throw new Error(t("teamImport.memberNoName", { number: index + 1 }));
    }
    return {
      name: value.name.trim(),
      title: typeof value.title === "string" ? value.title.trim() : "",
    };
  });
  return {
    manifest,
    kind: "team",
    name: team.name.trim(),
    description: typeof team.description === "string" ? team.description.trim() : "",
    members,
    rooms: root.version === 1 && team.room && typeof team.room === "object" ? 1 : 0,
    playbooks: 0,
    routines: 0,
    apps: [],
  };
}

function markdownPackage(markdown: string): unknown {
  const frontmatter = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontmatter) throw new Error(t("teamImport.markdownNoFrontmatter"));
  let metadata: unknown;
  try {
    metadata = strictYamlParse(frontmatter[1]!, { maxDepth: 32, maxAliasCount: 0 });
  } catch {
    throw new Error(t("teamImport.markdownBadYaml"));
  }
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    throw new Error(t("teamImport.markdownNoBlueprint"));
  }
  const { komabot, ...pkg } = metadata as Record<string, unknown>;
  if (komabot !== 1 && komabot !== 2) throw new Error(t("teamImport.markdownVersion"));
  return { format: "komabot.package", version: komabot === 2 ? 2 : 1, package: pkg };
}

export function previewFromServerReview(review: ServerImportReviewPreview, rawManifest?: unknown): PendingTeamImport {
  const receipt: ImportReceipt = {
    receiptId: review.receiptId,
    planDigest: review.planDigest,
    expiresAt: review.expiresAt,
  };
  const { contents } = review;
  if (review.sourceKind === "backup") {
    return {
      manifest: rawManifest ?? { receiptId: review.receiptId },
      kind: "backup",
      name: contents.name,
      description: TEAM_BACKUP_CONTENTS,
      members: contents.bots.map((bot) => ({ name: bot.name, title: bot.title })),
      rooms: contents.rooms.length,
      playbooks: contents.playbooks.length,
      routines: contents.routines.length,
      apps: [],
      warnings: contents.warnings,
      receipt,
      serverPreview: review,
    };
  }
  if (review.sourceKind === "manifest") {
    return {
      manifest: rawManifest ?? { receiptId: review.receiptId },
      kind: "team",
      name: contents.name,
      teamName: contents.teamName ?? contents.name,
      description: contents.summary ?? "",
      members: contents.bots.map((bot) => ({ name: bot.name, title: bot.title })),
      rooms: contents.rooms.length,
      playbooks: 0,
      routines: 0,
      apps: [],
      receipt,
      serverPreview: review,
    };
  }
  const isLibrary = contents.library ?? (contents.bots.length === 0 && (contents.presets.length > 0 || (contents.offeredSkills?.length ?? 0) > 0));
  const offered = new Set(contents.offeredSkills ?? []);
  return {
    manifest: rawManifest ?? { receiptId: review.receiptId },
    kind: "package",
    version: 2,
    ...(isLibrary ? { library: true } : {}),
    name: contents.name,
    teamName: contents.teamName ?? contents.name,
    ...(contents.chiefOfStaff ? { chiefOfStaff: contents.chiefOfStaff } : {}),
    ...(contents.brief ? { brief: contents.brief } : {}),
    description: contents.summary ?? contents.tagline ?? "",
    members: contents.bots.map((bot) => ({ name: bot.name, title: bot.title })),
    rooms: contents.rooms.length,
    playbooks: contents.playbooks.length,
    routines: contents.routines.length,
    apps: contents.requirements.map((app) => ({ label: app.label, optional: app.optional === true })),
    skills: contents.skills.filter((skill) => !offered.has(skill.name)).map((skill) => skill.name),
    ...(contents.offeredSkills?.length ? { offeredSkills: [...contents.offeredSkills] } : {}),
    connections: contents.connections.map((conn) => ({ label: conn.label, url: conn.url, values: conn.headerNames.length })),
    notes: contents.bots.reduce((sum, bot) => sum + bot.starterMemoryCount, 0),
    presets: contents.presets.map((p) => p.name),
    receipt,
    serverPreview: review,
  };
}

function sharedTeamPreview(document: PackageDocument, manifest: unknown): PendingTeamImport {
  const pkg = document.package;
  if (!pkg.agents.length) return libraryPreview(document, manifest);
  const referenced = new Set(pkg.agents.flatMap((agent) => agent.skills ?? []));
  const leader = pkg.team?.leader ? pkg.agents.find((agent) => agent.key === pkg.team?.leader)?.name : undefined;
  return {
    manifest,
    kind: "package",
    version: 2,
    name: pkg.name,
    teamName: pkg.team?.name ?? pkg.name,
    description: pkg.summary,
    members: pkg.agents.map((agent) => ({ name: agent.name, title: agent.title ?? "" })),
    ...(leader ? { chiefOfStaff: leader } : {}),
    ...(pkg.team?.brief?.trim() ? { brief: pkg.team.brief } : {}),
    pictures: pkg.agents.map((agent) => agent.appearance.avatar
      ? `data:${agent.appearance.avatar.mime};base64,${agent.appearance.avatar.data}`
      : null),
    rooms: pkg.rooms?.length ?? 0,
    playbooks: pkg.playbooks?.length ?? 0,
    routines: pkg.routines?.length ?? 0,
    apps: pkg.requirements.apps.map((app) => ({ label: app.label, optional: app.optional === true })),
    skills: (pkg.skills?.entries ?? []).filter((skill) => referenced.has(skill.name)).map((skill) => skill.name),
    offeredSkills: (pkg.skills?.entries ?? []).filter((skill) => !referenced.has(skill.name)).map((skill) => skill.name),
    connections: (pkg.connections ?? []).map((connection) => ({
      label: connection.label, url: connection.mcp.url, values: connection.mcp.valueNames.length,
    })),
    notes: pkg.agents.reduce((total, agent) => total + Object.keys(agent.seed?.memory ?? {}).length, 0),
    presets: (pkg.presets ?? []).map((preset) => preset.name),
  };
}

function libraryPreview(document: PackageDocument, manifest: unknown): PendingTeamImport {
  const pkg = document.package;
  if (!pkg.presets?.length) throw new Error(t("teamImport.libraryEmpty"));
  return {
    manifest,
    kind: "package",
    version: 2,
    library: true,
    name: pkg.name,
    description: pkg.summary,
    members: [],
    rooms: 0,
    playbooks: pkg.playbooks?.length ?? 0,
    routines: 0,
    apps: [],
    skills: [],
    offeredSkills: (pkg.skills?.entries ?? []).filter((skill) => !pkg.presets!.some((preset) => preset.skills?.includes(skill.name))).map((skill) => skill.name),
    presets: pkg.presets.map((preset) => preset.name),
  };
}

function packagePreview(root: Record<string, unknown>, manifest: unknown): PendingTeamImport {
  if (typeof root.version === "number" && root.version > PACKAGE_VERSION) throw new Error(t("teamImport.newer"));
  if (root.version === PACKAGE_VERSION) return sharedTeamPreview(parsePackageDocument(manifest), manifest);
  if (root.version !== 1) throw new Error(t("teamImport.playbookVersion", { version: String(root.version) }));
  if (!root.package || typeof root.package !== "object" || Array.isArray(root.package)) {
    throw new Error(t("teamImport.playbookMissing"));
  }
  const pkg = root.package as Record<string, unknown>;
  if (typeof pkg.name !== "string" || !pkg.name.trim()) throw new Error(t("teamImport.playbookNoName"));
  if (!Array.isArray(pkg.agents) || pkg.agents.length === 0) throw new Error(t("teamImport.playbookNoBots"));
  if (pkg.agents.length > 200) throw new Error(t("teamImport.playbookTooMany"));
  const members = pkg.agents.map((agent, index) => {
    if (!agent || typeof agent !== "object" || Array.isArray(agent)) throw new Error(t("teamImport.botInvalid", { number: index + 1 }));
    const value = agent as Record<string, unknown>;
    if (typeof value.name !== "string" || !value.name.trim()) throw new Error(t("teamImport.botNoName", { number: index + 1 }));
    return { name: value.name.trim(), title: typeof value.title === "string" ? value.title.trim() : "" };
  });
  const chiefKey = typeof pkg.chiefOfStaff === "string" ? pkg.chiefOfStaff : undefined;
  const chief = chiefKey
    ? (pkg.agents as Array<Record<string, unknown>>).find((agent) => agent.key === chiefKey)?.name
    : undefined;
  const requirements = pkg.requirements && typeof pkg.requirements === "object" && !Array.isArray(pkg.requirements)
    ? pkg.requirements as Record<string, unknown>
    : {};
  const apps = Array.isArray(requirements.apps)
    ? requirements.apps.flatMap((app) => {
        if (!app || typeof app !== "object" || Array.isArray(app)) return [];
        const value = app as Record<string, unknown>;
        return typeof value.label === "string"
          ? [{ label: value.label.trim(), optional: value.optional === true }]
          : [];
      })
    : [];
  const skills = pkg.skills && typeof pkg.skills === "object" && !Array.isArray(pkg.skills)
    ? (pkg.skills as Record<string, unknown>).entries
    : undefined;
  return {
    manifest,
    kind: "package",
    version: 1,
    name: pkg.name.trim(),
    description: typeof pkg.summary === "string" ? pkg.summary.trim() : "",
    members,
    ...(typeof chief === "string" ? { chiefOfStaff: chief } : {}),
    rooms: Array.isArray(pkg.rooms) ? pkg.rooms.length : 0,
    playbooks: Array.isArray(pkg.playbooks) ? pkg.playbooks.length : 0,
    routines: Array.isArray(pkg.routines) ? pkg.routines.length : 0,
    apps,
    skills: Array.isArray(skills) ? skills.flatMap((skill) => {
      if (!skill || typeof skill !== "object" || Array.isArray(skill)) return [];
      const { name } = skill as Record<string, unknown>;
      return typeof name === "string" && name.trim() ? [name.trim()] : [];
    }) : [],
  };
}
