import { LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_MAP, WORKSPACE_BACKUP_CLIENT_KEYS, type WorkspaceBackupClientState } from "../../shared/workspace-backup-client";

export const WORKSPACE_RESTORE_MARKER = "komabot-pending-workspace-restore";

export function collectWorkspaceClientState(storage: Pick<Storage, "getItem"> = localStorage): WorkspaceBackupClientState {
  const result: WorkspaceBackupClientState = {};
  for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) {
    const value = storage.getItem(key);
    if (value !== null) result[key] = value;
  }
  return result;
}

/** Replace only allowlisted keys; authentication and unrelated app state survive. Accepts legacy komabot-* keys from pre-migration backups. */
export function applyWorkspaceClientState(value: unknown, storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid backup browser state");
  const values = value as Record<string, unknown>;
  const allowed = new Set<string>(WORKSPACE_BACKUP_CLIENT_KEYS);
  const normalized: Record<string, string> = {};
  for (const [key, entry] of Object.entries(values)) {
    if (typeof entry !== "string") throw new Error("Invalid backup browser state");
    if (allowed.has(key)) {
      normalized[key] = entry;
    } else if (Object.hasOwn(LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_MAP, key)) {
      const canonical = LEGACY_WORKSPACE_BACKUP_CLIENT_KEY_MAP[key]!;
      if (!Object.hasOwn(normalized, canonical)) normalized[canonical] = entry;
    } else {
      throw new Error("Invalid backup browser state");
    }
  }
  const original = collectWorkspaceClientState(storage);
  try {
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) storage.removeItem(key);
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) {
      if (Object.hasOwn(normalized, key)) storage.setItem(key, normalized[key]!);
    }
  } catch (error) {
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) storage.removeItem(key);
    for (const key of WORKSPACE_BACKUP_CLIENT_KEYS) {
      if (original[key] !== undefined) storage.setItem(key, original[key]);
    }
    throw error;
  }
}
