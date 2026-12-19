import type { ApprovalMode } from "../shared/approval-mode.ts";
import type { ConnectorScopes } from "../shared/connector-scopes.ts";
import type { PhoneApps } from "../shared/phone-apps.ts";
import type { ToolScope } from "../shared/tool-scope.ts";
import type { ConnectorToolGrant } from "../shared/wire.ts";

export type BotImportOriginKind = "package" | "team" | "backup" | "preset" | "grok" | "chief-template";

/** Server-authored provenance for bots instantiated from portable artifacts or templates. */
export interface BotImportOrigin {
  kind: BotImportOriginKind;
  at: number;
}

export interface ImportedBaselineFields {
  approvalMode: ApprovalMode;
  autoApprove: boolean;
  alwaysAllow: string[];
  toolScope: ToolScope;
  mcpServers: string[];
  composio: boolean;
  connectorTools: Record<string, ConnectorToolGrant>;
  connectorScopes: ConnectorScopes;
  computer: "off";
  browser: boolean;
  phoneApps: PhoneApps;
}

export function importedBaselineFields(): ImportedBaselineFields {
  return {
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
  };
}

export function importedTaskBaseline(): { approvalMode: "ask"; autoApprove: false; alwaysAllow: string[] } {
  return { approvalMode: "ask", autoApprove: false, alwaysAllow: [] };
}

export function applyProtectedImportBaseline(
  bot: { cwd?: string; importOrigin?: BotImportOrigin },
  kind: BotImportOriginKind,
  at: number,
): void {
  Object.assign(bot, importedBaselineFields(), { importOrigin: { kind, at } });
  delete bot.cwd;
}

/** Only fresh server-authored import records carry SPEC A protection; pre-existing unstamped records stay unchanged. */
export function isProtectedImport(bot: { importOrigin?: BotImportOrigin } | null | undefined): boolean {
  return Boolean(bot && bot.importOrigin);
}
