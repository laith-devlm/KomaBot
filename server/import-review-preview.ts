import { botBodyId } from "../shared/bot-body.ts";
import { canonicalJson, type PackageDocument, type PackageRoutineSchedule } from "../shared/package-format.ts";
import { scanSkillText } from "../shared/skill-md.ts";
import type { TeamBackup } from "../shared/team-backup.ts";
import { importedBaselineFields } from "./imported-baseline.ts";
import type { DestinationSpec, ImportReviewPreview } from "./import-review.ts";
import type { GithubImportProvenance } from "./package-import.ts";
import { cleanSchedule } from "./routine-schedules.ts";
import type { ParsedTeamManifest } from "./team-manifest.ts";

export function derivedScopeDefaults(
  sourceKind: ImportReviewPreview["sourceKind"],
): ImportReviewPreview["scopeDefaults"] {
  const baseline = importedBaselineFields();
  return {
    protectedImport: sourceKind === "backup" ? "backup" : sourceKind === "manifest" ? "team" : "package",
    approvalDefault: baseline.approvalMode,
    autoApprove: baseline.autoApprove,
    toolGrantsEmpty:
      baseline.alwaysAllow.length === 0 &&
      (baseline.toolScope.allow?.length ?? 0) === 0 &&
      baseline.mcpServers.length === 0 &&
      Object.keys(baseline.connectorTools).length === 0 &&
      Object.keys(baseline.connectorScopes.apps).length === 0,
    capabilitiesDisabled:
      !baseline.composio &&
      baseline.computer === "off" &&
      !baseline.browser &&
      Object.keys(baseline.phoneApps).length === 0,
    skillsEnabledAfterInstall: false,
    routinesEnabledAfterInstall: false,
    trustAuthority:
      sourceKind === "org" ? "organization" : sourceKind === "github" || sourceKind === "registry" ? "untrusted-remote" : "untrusted-local",
  };
}

function scheduleSummaryText(schedule: { type: string; expression?: string; time?: string; everyMinutes?: number; at?: number }): string {
  if (schedule.type === "cron") return `cron: ${schedule.expression ?? ""}`;
  if (schedule.type === "daily") return `daily at ${schedule.time ?? ""}`;
  if (schedule.type === "interval") return `every ${schedule.everyMinutes ?? 0}m`;
  if (schedule.type === "once") return `once at ${schedule.at ?? 0}`;
  return schedule.type;
}

function registrySchedulePreserved(schedule: PackageRoutineSchedule): boolean {
  try {
    return canonicalJson(cleanSchedule(schedule, Date.now())) === canonicalJson(schedule);
  } catch {
    return false;
  }
}

export function unsupportedRegistryEffect(document: PackageDocument): string | undefined {
  const pkg = document.package;
  if (!pkg.team?.leader) return "A Chief of Staff is required.";
  if (pkg.team.brief?.trim()) return "Team briefs are unavailable for registry installation.";
  if (pkg.playbooks?.length || pkg.presets?.length || pkg.connections?.length) return "Registry installation does not support playbooks, presets, or connection proposals.";
  const assigned = new Set(pkg.agents.flatMap((agent) => agent.skills ?? []));
  if (pkg.skills?.entries.some((skill) => !assigned.has(skill.name))) return "Every registry skill must be assigned to a bot.";
  if (pkg.agents.some((agent) => agent.recordBrowserSteps || agent.appearance.avatar || agent.playbooks?.length || agent.connections?.length || Object.keys(agent.seed?.memory ?? {}).length)) {
    return "A bot needs an unsupported asset, starting state, or setting.";
  }
  if (pkg.agents.some(({ appearance }) => appearance.mascotBody && botBodyId(appearance.mascotBody) !== appearance.mascotBody)) return "A bot uses an unavailable mascot.";
  if (pkg.requirements.apps.some((app) => app.optional !== true)) return "This package requires a connected app during installation.";
  if (pkg.routines?.some((routine) => routine.enabledAfterInstall || routine.schedule.type === "once" || !registrySchedulePreserved(routine.schedule) ||
    (routine.timeoutMinutes !== undefined && (routine.timeoutMinutes < 5 || routine.timeoutMinutes > 240)) ||
    (routine.room && (routine.continuity || routine.runOn === "cloud")))) return "A routine cannot be installed paused with its declared settings.";
}

export function packagePreviewContents(
  document: PackageDocument,
  source: "file" | "github" | "org" | "registry",
  github?: GithubImportProvenance,
): {
  contents: ImportReviewPreview["contents"];
  requiredEffects: string[];
  withheldEffects: Array<{ item: string; reason: string }>;
} {
  const pkg = document.package;
  const skillByName = new Map((pkg.skills?.entries ?? []).map((skill) => [skill.name, skill]));
  const referencedSkills = new Set(pkg.agents.flatMap((agent) => agent.skills ?? []));
  const offeredSkills = (pkg.skills?.entries ?? [])
    .filter((skill) => !referencedSkills.has(skill.name))
    .map((skill) => skill.name);
  const chiefAgent = pkg.team?.leader ? pkg.agents.find((agent) => agent.key === pkg.team?.leader) : undefined;
  const bots = pkg.agents.map((agent) => ({
    key: agent.key,
    name: agent.name,
    title: agent.title ?? "",
    description: agent.description ?? "",
    ...(agent.soul !== undefined ? { soul: agent.soul } : {}),
    ...(source === "registry" ? { appearance: { color: agent.appearance.color, ...(agent.appearance.mascotBody ? { mascotBody: agent.appearance.mascotBody } : {}), ...(agent.appearance.mascotExpression ? { mascotExpression: agent.appearance.mascotExpression } : {}) } } : {}),
    skills: [...(agent.skills ?? [])],
    playbooks: [...(agent.playbooks ?? [])],
    starterMemoryCount: Object.keys(agent.seed?.memory ?? {}).length,
  }));
  const skills = (pkg.skills?.entries ?? []).map((skill) => ({
    name: skill.name,
    description: skill.description,
    instructions: skill.instructions,
    source: source === "org" ? "org" : github ? `github:${github.owner}/${github.repo}@${github.commit}` : skill.source ?? `package:${pkg.id}`,
    warnings: scanSkillText(skill.instructions),
  }));
  const playbooks = (pkg.playbooks ?? []).map((pb) => ({
    key: pb.key,
    name: pb.name,
    summary: pb.summary,
    triggers: [...pb.triggers],
    instructions: pb.instructions,
  }));
  const rooms = (pkg.rooms ?? []).map((room) => ({
    key: room.key,
    name: room.name,
    members: [...room.members],
    ...(room.bulletin !== undefined ? { bulletin: room.bulletin } : {}),
    responder: room.defaultResponder.kind === "agent"
      ? room.defaultResponder.agent
      : room.defaultResponder.kind === "auto" && room.defaultResponder.agent
        ? `auto:${room.defaultResponder.agent}`
        : room.defaultResponder.kind,
  }));
  const routines = (pkg.routines ?? []).map((routine) => ({
    key: routine.key,
    name: routine.name,
    agent: routine.agent,
    ...(routine.room ? { room: routine.room } : {}),
    runOn: routine.runOn,
    scheduleSummary: scheduleSummaryText(routine.schedule),
    ...(source === "registry" ? {
      schedule: structuredClone(routine.schedule),
      durationMinutes: routine.durationMinutes,
      timeoutMinutes: routine.timeoutMinutes,
      overlap: routine.overlap,
      continuity: routine.continuity,
      runOnStartup: routine.runOnStartup,
    } : {}),
    prompt: routine.prompt,
    enabledAfterInstall: false as const,
  }));
  const presets = (pkg.presets ?? []).map((preset) => ({
    key: preset.key,
    name: preset.name,
    ...(preset.description ? { description: preset.description } : {}),
    ...(preset.bot.soul ? { soul: preset.bot.soul } : {}),
  }));
  const connections = (pkg.connections ?? []).map((conn) => ({
    key: conn.key,
    label: conn.label,
    reason: conn.reason,
    transport: conn.mcp.transport,
    url: conn.mcp.url,
    headerNames: [...conn.mcp.valueNames],
  }));
  const requirements = pkg.requirements.apps.map((app) => ({ ...app }));

  const requiredEffects: string[] = [];
  if (source === "registry") {
    requiredEffects.push("create_section", "set_chief_of_staff");
  }
  if (bots.length) requiredEffects.push(`create_bots:${bots.length}`);
  const skillCount = source === "registry" ? pkg.agents.flatMap((agent) => agent.skills ?? []).length : referencedSkills.size;
  if (skillCount) requiredEffects.push(`install_skills:${skillCount}`);
  if (offeredSkills.length) requiredEffects.push(`offer_skills:${offeredSkills.length}`);
  if (rooms.length) requiredEffects.push(`create_rooms:${rooms.length}`);
  if (routines.length) requiredEffects.push(`create_paused_routines:${routines.length}`);
  if (connections.length) requiredEffects.push(`register_mcp_slots:${connections.length}`);
  if (presets.length) requiredEffects.push(`register_presets:${presets.length}`);

  const withheldEffects: Array<{ item: string; reason: string }> = [];
  if (source === "registry" && (pkg.requirements.capabilities.length || pkg.requirements.apps.length || pkg.requirements.platforms?.length)) {
    withheldEffects.push({ item: "requirements", reason: "metadata_only_no_grants" });
  }
  if (bots.length > 0) {
    withheldEffects.push({ item: "tool_and_capability_grants", reason: "withheld_by_imported_baseline" });
  }
  for (const agent of pkg.agents) {
    if (agent.approval === "auto") {
      withheldEffects.push({ item: `agents[${agent.key}].approval`, reason: "forced_to_ask_baseline" });
    }
    if (agent.connections?.length) {
      withheldEffects.push({ item: `agents[${agent.key}].connections`, reason: "withheld_by_imported_baseline" });
    }
  }
  if (referencedSkills.size > 0) {
    withheldEffects.push({ item: "skills", reason: "skills_start_disabled" });
  }
  for (const skillName of skillByName.keys()) {
    if (!referencedSkills.has(skillName)) {
      withheldEffects.push({ item: `skills[${skillName}]`, reason: "offered_on_library_only" });
    }
  }
  if (connections.length > 0) {
    withheldEffects.push({ item: "connections", reason: "created_disabled_without_credentials" });
  }
  for (const routine of pkg.routines ?? []) {
    if (routine.enabledAfterInstall) {
      withheldEffects.push({ item: `routines[${routine.key}].enabledAfterInstall`, reason: "routines_start_paused" });
    }
  }

  return {
    contents: {
      name: pkg.name,
      ...(pkg.team?.name ? { teamName: pkg.team.name } : {}),
      ...(pkg.agents.length === 0 ? { library: true } : {}),
      ...(chiefAgent ? { chiefOfStaff: chiefAgent.name } : {}),
      ...(pkg.team?.brief?.trim() ? { brief: pkg.team.brief } : {}),
      tagline: pkg.tagline,
      summary: pkg.summary,
      author: { name: pkg.author.name, ...(pkg.author.github ? { github: pkg.author.github } : {}) },
      ...(source === "registry" && pkg.license ? { license: pkg.license } : {}),
      warnings: [],
      bots,
      skills,
      offeredSkills,
      playbooks,
      rooms,
      routines,
      presets,
      connections,
      requirements,
      ...(source === "registry" ? { requirementCapabilities: [...pkg.requirements.capabilities], requirementPlatforms: [...(pkg.requirements.platforms ?? [])] } : {}),
    },
    requiredEffects,
    withheldEffects,
  };
}

export function manifestPreviewContents(
  manifest: ParsedTeamManifest,
  dest: DestinationSpec,
): {
  contents: ImportReviewPreview["contents"];
  requiredEffects: string[];
  withheldEffects: Array<{ item: string; reason: string }>;
} {
  const bots = manifest.team.members.map((member) => ({
    key: member.key,
    name: member.name,
    title: member.title,
    description: member.description,
    ...(member.soul !== undefined ? { soul: member.soul } : {}),
    skills: [],
    playbooks: [],
    starterMemoryCount: 0,
  }));
  const declaredRoom = manifest.team.room;
  const rooms: ImportReviewPreview["contents"]["rooms"] = [];
  if (declaredRoom) {
    rooms.push({
      key: "team-room",
      name: dest.mode === "project" && dest.room ? dest.room : declaredRoom.name,
      members: bots.map((b) => b.key),
      bulletin: declaredRoom.bulletin,
      responder: declaredRoom.defaultResponder.kind === "member"
        ? declaredRoom.defaultResponder.member
        : declaredRoom.defaultResponder.kind === "auto" && declaredRoom.defaultResponder.member
          ? `auto:${declaredRoom.defaultResponder.member}`
          : declaredRoom.defaultResponder.kind,
    });
  } else if (dest.mode === "project" && dest.room) {
    rooms.push({
      key: "project-room",
      name: dest.room,
      members: bots.map((b) => b.key),
      responder: "mentions",
    });
  }

  const requiredEffects = [`create_bots:${bots.length}`];
  if (rooms.length > 0) requiredEffects.push(`create_rooms:${rooms.length}`);
  if (dest.mode === "project" && dest.cwd !== null) requiredEffects.push("bind_project_folder");

  return {
    contents: {
      name: manifest.team.name,
      teamName: manifest.team.name,
      summary: manifest.team.description,
      warnings: [],
      bots,
      skills: [],
      offeredSkills: [],
      playbooks: [],
      rooms,
      routines: [],
      presets: [],
      connections: [],
      requirements: [],
    },
    requiredEffects,
    withheldEffects: [{ item: "tool_and_capability_grants", reason: "withheld_by_imported_baseline" }],
  };
}

export function backupPreviewContents(backup: TeamBackup): {
  contents: ImportReviewPreview["contents"];
  requiredEffects: string[];
  withheldEffects: Array<{ item: string; reason: string }>;
} {
  const bots = backup.bots.map((bot) => ({
    key: bot.key,
    name: bot.name,
    title: bot.title,
    description: bot.description,
    ...(bot.soul !== undefined ? { soul: bot.soul } : {}),
    skills: [],
    playbooks: bot.playbooks.map((p) => p.name),
    starterMemoryCount: (bot.memory?.topics.length ?? 0) + (bot.memory?.file ? 1 : 0),
  }));
  const playbooks = backup.bots.flatMap((bot) =>
    bot.playbooks.map((pb) => ({
      key: `${bot.key}:${pb.key}`,
      name: pb.name,
      summary: pb.summary,
      triggers: [...pb.triggers],
      instructions: pb.instructions,
    })),
  );
  const rooms = backup.groups.map((group) => ({
    key: group.key,
    name: group.name,
    members: [...group.memberIds],
    bulletin: group.bulletin,
    responder: group.defaultResponder.kind === "member"
      ? group.defaultResponder.botId
      : group.defaultResponder.kind === "auto" && group.defaultResponder.fallbackBotId
        ? `auto:${group.defaultResponder.fallbackBotId}`
        : group.defaultResponder.kind,
  }));
  const routines = backup.routines.map((routine, idx) => ({
    key: `backup-routine-${idx + 1}`,
    name: routine.name,
    agent: routine.botId,
    ...(routine.groupId ? { room: routine.groupId } : {}),
    runOn: routine.runOn,
    scheduleSummary: scheduleSummaryText(routine.schedule),
    prompt: routine.prompt,
    enabledAfterInstall: false as const,
  }));
  const requiredEffects = [
    `create_bots:${bots.length}`,
    ...(rooms.length ? [`create_rooms:${rooms.length}`] : []),
    ...(routines.length ? [`create_paused_routines:${routines.length}`] : []),
  ];
  const withheldEffects: Array<{ item: string; reason: string }> = [
    { item: "tool_grants", reason: "grants_cleared_on_backup_import" },
    { item: "approval_and_capabilities", reason: "forced_to_ask_baseline" },
  ];
  if (routines.length > 0) {
    withheldEffects.push({ item: "routines", reason: "routines_start_paused" });
  }
  return {
    contents: {
      name: backup.name,
      warnings: [...backup.warnings],
      bots,
      skills: [],
      offeredSkills: [],
      playbooks,
      rooms,
      routines,
      presets: [],
      connections: [],
      requirements: [],
    },
    requiredEffects,
    withheldEffects,
  };
}
