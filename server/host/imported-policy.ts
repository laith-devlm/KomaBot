import { levelWithin, type ApprovalMode } from "../../shared/approval-mode.ts";
import type { CloudEngine } from "../../shared/cloud-computer.ts";
import { canUseMcpServer, parseToolScope, type ToolScope } from "../../shared/tool-scope.ts";
import { assertToolScopeSupported } from "../../shared/tool-scope-support.ts";
import type { AppConfig } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { isProtectedImport, type BotImportOrigin } from "../imported-baseline.ts";
import { serverLine } from "../server-lines.ts";
import type { ParsedTriggerRequest } from "../trigger-tools.ts";
import type { RoutineRunOn, RoutineTarget } from "../routines.ts";
import type { BotRecord } from "../store.ts";
import { cloudPlaceRefusal, computerToolsRefusal, type ComputerWant, type PlaceSource } from "../surface.ts";
import { settingsTurnFields } from "../turn-settings.ts";

export { isProtectedImport };

type ProtectedSubject = { importOrigin?: BotImportOrigin } | null | undefined;

export interface ImportedPolicyDeps {
  cfg(): AppConfig;
  dataDir: string;
  restrictsMcp(): boolean;
}

export function parseBotToolScope(bot: Pick<BotRecord, "toolScope">): ToolScope | undefined {
  const parsed = parseToolScope(bot.toolScope);
  if (!parsed.ok) {
    throw Object.assign(
      new Error("This bot's tool selection is invalid. Open Access settings and save a valid selection before starting a turn."),
      { status: 409, code: "tool_scope" },
    );
  }
  return parsed.scope;
}

export function resolveTurnToolScope(bot: Pick<BotRecord, "toolScope">, driverKind: string): ToolScope | undefined {
  const scope = parseBotToolScope(bot);
  try {
    return assertToolScopeSupported(driverKind, scope);
  } catch (error) {
    throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { status: 409, code: "tool_scope" });
  }
}

export function tryResolveTurnToolScope(
  bot: Pick<BotRecord, "toolScope">,
  driverKind: string | undefined,
): { scope?: ToolScope; refusal?: string } {
  if (!driverKind) return {};
  try {
    return { scope: resolveTurnToolScope(bot, driverKind) };
  } catch (error) {
    return { refusal: error instanceof Error ? error.message : String(error) };
  }
}

export function allowsCloudRoutineOverride(
  bot: ProtectedSubject & Pick<BotRecord, "computer">,
  runOn?: RoutineRunOn,
): boolean {
  return runOn === "cloud" && (!isProtectedImport(bot) || bot.computer !== "off");
}

export function assertProtectedCloudRoutineAllowed(
  bot: ProtectedSubject & Pick<BotRecord, "computer">,
  toolScope: ToolScope | undefined,
  runOn?: RoutineRunOn,
): void {
  if (isProtectedImport(bot) && runOn === "cloud" && (bot.computer === "off" || !canUseMcpServer(toolScope, "computer"))) {
    throw Object.assign(
      new Error("This routine requires a cloud computer, which is unavailable in this bot's Access settings."),
      { status: 409, code: "computer_off" },
    );
  }
}

export function importedServerAllowed(
  bot: ProtectedSubject,
  toolScope: ToolScope | undefined,
  server: string,
): boolean {
  return !isProtectedImport(bot) || canUseMcpServer(toolScope, server);
}

export function turnComputerPlaceRefusal(
  bot: ProtectedSubject & Pick<BotRecord, "name">,
  toolScope: ToolScope | undefined,
  wants: ComputerWant,
  placeSource: PlaceSource | undefined,
  engine: () => CloudEngine & { name: string },
): Error | null {
  if (!placeSource) return null;
  if (wants !== "cloud" && !(isProtectedImport(bot) && (wants === "local" || wants === "vm"))) return null;
  const cloudRefusal = wants === "cloud" ? cloudPlaceRefusal(engine(), placeSource, bot.name) : null;
  return cloudRefusal ?? computerToolsRefusal(toolScope, placeSource, bot.name);
}

export function roomComputerToolsRefusal(
  bot: Pick<BotRecord, "name" | "toolScope" | "importOrigin">,
  toolScope: ToolScope | undefined,
  engine: () => CloudEngine & { name: string },
  computer: ComputerWant,
  hasTeamComputer: boolean,
): Error | null {
  if (!hasTeamComputer && computer === "cloud") {
    const unsupported = cloudPlaceRefusal(engine(), "room", bot.name)
      ?? computerToolsRefusal(bot.toolScope, "room", bot.name);
    if (unsupported) return unsupported;
  }
  if (isProtectedImport(bot) && (hasTeamComputer || computer === "cloud" || computer === "vm" || computer === "local")) {
    return computerToolsRefusal(toolScope, "room", bot.name);
  }
  return null;
}

export function burstBotDefaultModel(
  bot: ProtectedSubject & Pick<BotRecord, "modelSelection">,
  taskSelection: ModelSelection | undefined,
  pickFallback: (own: ModelSelection) => ModelSelection,
): ModelSelection {
  const own = taskSelection ?? bot.modelSelection;
  return isProtectedImport(bot) ? own : pickFallback(own);
}

export function importedHandoffRefusal(
  sender: ProtectedSubject,
  target: ProtectedSubject & { name: string },
  passiveNoWake = false,
  language?: string,
): string | null {
  if (passiveNoWake) return null;
  if (isProtectedImport(sender) || isProtectedImport(target)) {
    return serverLine(language, "server.imported.handoffRefused", { name: target.name });
  }
  return null;
}

export function assertImportedHandoffAllowed(
  sender: ProtectedSubject,
  target: ProtectedSubject & { name: string },
): void {
  const refusal = importedHandoffRefusal(sender, target, false);
  if (refusal) throw new Error(refusal);
}

export function importedRetryRefusal(from: ProtectedSubject, target: ProtectedSubject): string | null {
  return isProtectedImport(from) || isProtectedImport(target)
    ? "Cannot retry a teammate thread across a protected import boundary."
    : null;
}

export function clampProtectedThreadInheritance<T extends { approvalMode?: ApprovalMode }>(
  bot: BotRecord,
  sourceBot: BotRecord,
  fromThreadId: string,
  inherited: T,
  approvalModeForTurn: (target: BotRecord, peerInitiated: boolean, threadId: string) => ApprovalMode,
): T {
  if (!isProtectedImport(bot) || inherited.approvalMode !== undefined) return inherited;
  const sourceApproval = approvalModeForTurn(sourceBot, false, fromThreadId);
  const botApproval = approvalModeForTurn(bot, false, bot.threadId);
  const sourceAllowed = new Set(sourceBot.alwaysAllow ?? []);
  const extraAlwaysAllow = sourceApproval !== "full" && (bot.alwaysAllow ?? []).some((entry) => !sourceAllowed.has(entry));
  return !extraAlwaysAllow && levelWithin(botApproval, sourceApproval)
    ? inherited
    : { ...inherited, approvalMode: "ask" as const };
}

export function importedChiefPeerRefusal(
  proposer: ProtectedSubject,
  target: ProtectedSubject,
  noun: string,
): string | null {
  return isProtectedImport(proposer) && !isProtectedImport(target)
    ? `an imported Chief cannot change an unimported teammate's ${noun}`
    : null;
}

export function importedProfileChangeRefusal(
  target: ProtectedSubject & { cwd?: string },
  nextCwd: string | undefined,
): string | null {
  return isProtectedImport(target) && nextCwd !== undefined && nextCwd !== target.cwd
    ? "Imported bots require Access settings before assigning a working folder"
    : null;
}

function requestedRunOnOf(request: Extract<ParsedTriggerRequest, { ok: true }>): string | undefined {
  const payload = request.kind === "schedule"
    ? (request.proposal.action === "create" ? request.proposal.routine : request.proposal.changes)
    : request.kind === "webhook"
      ? (request.operation.action === "create" ? request.operation.webhook : request.operation.changes)
      : (request.operation.action === "create" ? request.operation.trigger : request.operation.changes);
  if (!payload || typeof payload !== "object") return undefined;
  const raw = (payload as { runOn?: unknown }).runOn;
  if (raw === "cloud") return "cloud";
  if (raw === "komabot" || raw === "koma" || raw === "koma") return "komabot";
  return undefined;
}

function triggerActionOf(request: Extract<ParsedTriggerRequest, { ok: true }>): string {
  return request.kind === "schedule" ? request.proposal.action : request.operation.action;
}

export function importedTriggerRefusal(input: {
  from: BotRecord;
  forBotId?: string;
  request: Extract<ParsedTriggerRequest, { ok: true }>;
  store: {
    bot(id: string): BotRecord | undefined | null;
    group(id: string): { memberIds: string[] } | undefined | null;
  };
  routines?: { listRoutines(): Array<{ id: string; runOn?: RoutineRunOn; target?: RoutineTarget; groupId?: string }> };
  webhooks?: { list(): Array<{ id: string; runOn?: RoutineRunOn }> };
  appTrigger?: (id: string) => { runOn?: RoutineRunOn } | null | undefined;
}): { status: number; error: string } | null {
  const { from, forBotId, request, store, routines, webhooks, appTrigger } = input;
  const owner = store.bot(forBotId ?? from.id) ?? from;
  if (from.id !== owner.id && (isProtectedImport(from) || isProtectedImport(owner))) {
    return { status: 403, error: "Cannot set up or run triggers across a protected import boundary without explicit review." };
  }
  const action = triggerActionOf(request);
  if (!isProtectedImport(owner) || action === "pause" || action === "delete") return null;
  let ownerScope: ToolScope | undefined;
  try {
    ownerScope = parseBotToolScope(owner);
  } catch (error) {
    return { status: 409, error: error instanceof Error ? error.message : String(error) };
  }
  const existingRoutine = request.kind === "schedule" && request.proposal.routineId
    ? routines?.listRoutines().find((candidate) => candidate.id === request.proposal.routineId)
    : undefined;
  const existingRunOn = existingRoutine?.runOn
    ?? (request.kind === "webhook" && request.operation.webhookId
      ? webhooks?.list().find((candidate) => candidate.id === request.operation.webhookId)?.runOn
      : request.kind === "app" && request.operation.triggerId
        ? appTrigger?.(request.operation.triggerId)?.runOn
        : undefined);
  const runOn = requestedRunOnOf(request) ?? existingRunOn;
  if (runOn === "cloud") {
    try {
      assertProtectedCloudRoutineAllowed(owner, ownerScope, "cloud");
    } catch (error) {
      return { status: 409, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (request.kind === "app" && !canUseMcpServer(ownerScope, "composio")) {
    return { status: 403, error: "Imported bots require Composio access in Access settings before setting up or running app triggers." };
  }
  if (request.kind === "schedule") {
    const createFields = action === "create" && request.proposal.routine && typeof request.proposal.routine === "object"
      ? (request.proposal.routine as { target?: unknown; groupId?: unknown })
      : undefined;
    const rawTarget = createFields ? createFields.target : existingRoutine?.target;
    const groupId = createFields && typeof createFields.groupId === "string" ? createFields.groupId : existingRoutine?.groupId;
    const group = rawTarget === "room-goal" && groupId ? store.group(groupId) : undefined;
    const crossesBoundary = group?.memberIds.some((memberId) => {
      if (memberId === owner.id) return false;
      const member = store.bot(memberId);
      return Boolean(member && importedHandoffRefusal(owner, member) !== null);
    });
    if (crossesBoundary) {
      return { status: 403, error: "Cannot set up or run a team-goal trigger across a protected import boundary." };
    }
  }
  return null;
}

export function importedCopyRefusal(chief: ProtectedSubject, sourceBot: ProtectedSubject): string | null {
  return isProtectedImport(sourceBot) && !isProtectedImport(chief)
    ? "Cannot copy an imported bot into a newly created bot without explicit review."
    : null;
}

export function createImportedPolicy(deps: ImportedPolicyDeps) {
  function turnSettings(bot: ProtectedSubject) {
    const fields = settingsTurnFields(deps.cfg(), deps.dataDir, deps.restrictsMcp());
    if (isProtectedImport(bot)) delete fields.userSkillsDir;
    return fields;
  }

  function scopedMcpBot<T extends BotRecord>(bot: T, toolScope: ToolScope | undefined): T {
    if (!isProtectedImport(bot)) return bot;
    const allowed = (bot.mcpServers ?? Object.keys(deps.cfg().mcpServers ?? {}))
      .filter((name) => canUseMcpServer(toolScope, name));
    return { ...bot, mcpServers: allowed };
  }

  return { turnSettings, scopedMcpBot };
}
