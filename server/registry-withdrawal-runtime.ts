import type { InstallJournal, InstallRecord } from "./install-journal.ts";

export type WithdrawalOwner = { journalManaged?: true; installId: string; kind: string; key: string };
type Resource = { id: string; importOwner?: WithdrawalOwner };
type Run = { id: string; routineId: string; botId?: string; threadId?: string };

export type RegistryWithdrawalRuntime = {
  resource(kind: "bot" | "group" | "routine", id: string, operationId: string): Resource | null | undefined;
  interruptAllDirectThreads(botId: string): Promise<"complete" | "pending">;
  cancelOwnedRoom(groupId: string): "complete" | "pending" | Promise<"complete" | "pending">;
  activeRuns(): Iterable<Run>;
  cancelRun(id: string): Promise<"complete" | "pending">;
  revokeInternalCapabilitiesForThread(threadId: string): void;
  cancelBotRoomTurns(botId: string): "complete" | "pending";
};

const unresolved = new WeakMap<RegistryWithdrawalRuntime, Set<string>>();

export async function retireRegistryWithdrawal(journal: InstallJournal, operationId: string, runtime: RegistryWithdrawalRuntime): Promise<"complete" | "pending"> {
  let pending = unresolved.get(runtime)?.has(operationId) ?? false;
  const current = (): InstallRecord | undefined => {
    const record = journal.availabilityRecord(operationId);
    return record?.state === "committed" && record.provenance.source === "registry" && record.quarantine ? record : undefined;
  };
  let record: InstallRecord | undefined;
  try { record = current(); } catch { return "pending"; }
  if (!record) return "pending";
  const claims = record.claims.filter((claim) => claim.kind === "bot" || claim.kind === "group" || claim.kind === "routine");
  const owned = (claim: typeof claims[number]): boolean => {
    const latest = current();
    if (!latest || !latest.claims.some((c) => c.kind === claim.kind && c.key === claim.key && c.allocatedId === claim.allocatedId)) return false;
    const resource = runtime.resource(claim.kind as "bot" | "group" | "routine", claim.allocatedId, operationId);
    const owner = resource?.importOwner;
    return resource?.id === claim.allocatedId && owner?.journalManaged === true && owner.installId === operationId && owner.kind === claim.kind && owner.key === claim.key;
  };
  for (const claim of claims) {
    try {
      if (!owned(claim)) { pending = true; continue; }
      if (claim.kind === "group") {
        if (await runtime.cancelOwnedRoom(claim.allocatedId) !== "complete") pending = true;
      } else if (claim.kind === "bot") {
        try { if (runtime.cancelBotRoomTurns(claim.allocatedId) !== "complete") pending = true; } catch { pending = true; }
        if (!owned(claim)) { pending = true; continue; }
        try { if (await runtime.interruptAllDirectThreads(claim.allocatedId) !== "complete") pending = true; } catch { pending = true; }
      }
      if (claim.kind === "bot" || claim.kind === "routine") {
        for (const run of runtime.activeRuns()) {
          if (claim.kind === "bot" ? run.botId !== claim.allocatedId : run.routineId !== claim.allocatedId) continue;
          if (!owned(claim)) { pending = true; break; }
          if (run.threadId) runtime.revokeInternalCapabilitiesForThread(run.threadId);
          if (await runtime.cancelRun(run.id) !== "complete") pending = true;
        }
      }
    } catch { pending = true; }
  }
  if (pending) {
    let operations = unresolved.get(runtime);
    if (!operations) { operations = new Set(); unresolved.set(runtime, operations); }
    operations.add(operationId);
  }
  return pending ? "pending" : "complete";
}
