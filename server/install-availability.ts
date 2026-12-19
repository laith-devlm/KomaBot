import { join } from "node:path";
import { InstallJournal, type InstallRecord } from "./install-journal.ts";

type Owner = { installId: string; kind: string; key: string; journalManaged?: true };
type ManagedRecord = { id: string; importOwner?: Owner };
type Kind = "bot" | "group" | "routine" | "preset";
export type InstallAvailability = "available" | "missing" | "installing" | "rollback-pending" | "rolled-back" | "quarantined" | "wrong-claim" | "unavailable";

export function installAvailability(record: ManagedRecord, kind: Kind, lookup: (id: string) => InstallRecord | undefined): InstallAvailability {
  const owner = record.importOwner;
  if (owner?.journalManaged !== true) return "available";
  try {
    const install = lookup(owner.installId);
    if (!install) return "missing";
    if (install.state !== "committed") return install.state;
    if (install.quarantine) return "quarantined";
    if (install.operationId !== owner.installId || owner.kind !== kind || !install.claims.some((claim) => claim.kind === kind && claim.key === owner.key && claim.allocatedId === record.id)) return "wrong-claim";
    return "available";
  } catch {
    return "unavailable";
  }
}

export function recordMayRegisterSection(record: ManagedRecord, kind: "bot" | "group", lookup: (id: string) => InstallRecord | undefined): boolean {
  let install: InstallRecord | undefined;
  const status = installAvailability(record, kind, (id) => (install = lookup(id)));
  if (status !== "available") return false;
  if (!record.importOwner?.journalManaged) return true;
  return !!install && !install.sectionBrief && !install.claims.some((claim) => claim.kind === "section-brief");
}

export function installFrameAvailable(
  payload: Record<string, unknown>,
  store: { bot(id: string): ManagedRecord | null | undefined; group(id: string): ManagedRecord | null | undefined },
  lookup: (id: string) => InstallRecord | undefined,
): boolean {
  const kind = payload.kind;
  if (kind !== "bot" && kind !== "group") return true;
  const value = payload[kind] as { id?: unknown } | undefined;
  const record = typeof value?.id === "string" ? store[kind](value.id) : undefined;
  return !record || installAvailability(record, kind, lookup) === "available";
}

export function routineInstallAvailable(
  routine: ManagedRecord | undefined,
  target: { botId: string; groupId?: string },
  store: { bot(id: string): ManagedRecord | null | undefined; group(id: string): ManagedRecord | null | undefined },
  lookup: (id: string) => InstallRecord | undefined,
): boolean {
  const bot = store.bot(target.botId), group = target.groupId ? store.group(target.groupId) : undefined;
  return (!routine || installAvailability(routine, "routine", lookup) === "available") &&
    (!bot || installAvailability(bot, "bot", lookup) === "available") &&
    (!group || installAvailability(group, "group", lookup) === "available");
}

export function workspaceInstallJournal(dataDir: string, workspaceId: string): InstallJournal {
  return new InstallJournal(join(dataDir, "install-journal.json"), workspaceId);
}

export function assertInstallAvailable(record: ManagedRecord, kind: Kind, lookup: (id: string) => InstallRecord | undefined): void {
  const status = installAvailability(record, kind, lookup);
  if (status !== "available") throw Object.assign(new Error(`This ${kind === "group" ? "room" : kind} is unavailable: install ${status}.`), { status: 409, code: "install_unavailable" });
}
