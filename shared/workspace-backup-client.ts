// Exact app-owned browser state that belongs in an encrypted full backup.
// Never include cookies, authentication tokens, connection caches or unknown keys.
export const WORKSPACE_BACKUP_CLIENT_KEYS = [
  "komabot-drafts",
  "komabot-draft-attachments",
  "komabot-draft-send-ids",
  "komabot-draft-channel-modes",
  "komabot-skin",
  "komabot-show-threads",
  "komabot-show-run-card",
  "komabot-send-key",
  "komabot-color-user-bubbles",
  "komabot-chat-width",
  "komabot.sidebarDensity",
  "komabot.sidebarToolsLayout",
  "komabot.sidebarCollapsedSections.v1",
  "komabot.sidebarSectionOrder.v1",
  "komabot-analytics-opt-out",
  "komabot.remote-voice.v1",
] as const;

export const LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_MAP: Readonly<Record<string, (typeof WORKSPACE_BACKUP_CLIENT_KEYS)[number]>> = {
  "komabot-drafts": "komabot-drafts",
  "komabot-draft-attachments": "komabot-draft-attachments",
  "komabot-draft-send-ids": "komabot-draft-send-ids",
  "komabot-draft-channel-modes": "komabot-draft-channel-modes",
  "komabot-skin": "komabot-skin",
  "komabot-show-threads": "komabot-show-threads",
  "komabot-show-run-card": "komabot-show-run-card",
  "komabot-send-key": "komabot-send-key",
  "komabot-color-user-bubbles": "komabot-color-user-bubbles",
  "komabot-chat-width": "komabot-chat-width",
  "komabot-analytics-opt-out": "komabot-analytics-opt-out",
};

export type WorkspaceBackupClientState = Partial<Record<(typeof WORKSPACE_BACKUP_CLIENT_KEYS)[number], string>>;
