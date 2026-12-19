import type { RegistryWithdrawalRuntime } from "./registry-withdrawal-runtime.ts";

type Resource = NonNullable<ReturnType<RegistryWithdrawalRuntime["resource"]>>;
type Run = { id: string; routineId: string; botId?: string; threadId?: string };

export function createRegistryWithdrawalAdapter(host: {
  resource: RegistryWithdrawalRuntime["resource"];
  directBusy(botId: string): boolean;
  interruptAllDirectThreads(botId: string): Promise<void>;
  roomThreads(groupId: string): Iterable<string>;
  roomThreadOwned(groupId: string, threadId: string): boolean;
  roomBusy(groupId: string, threadId: string): boolean;
  cancelRoomThread(groupId: string, threadId: string): void | Promise<void>;
  cancelBotRoomTurns(botId: string): "complete" | "pending";
  activeRuns(): Iterable<Run>;
  cancelRun(id: string): Promise<unknown>;
  revokeInternalCapabilitiesForThread(threadId: string): void;
}): RegistryWithdrawalRuntime {
  return {
    resource: (kind, id, operationId): Resource | null | undefined => host.resource(kind, id, operationId),
    async interruptAllDirectThreads(botId) {
      const busy = host.directBusy(botId);
      await host.interruptAllDirectThreads(botId);
      return busy || host.directBusy(botId) ? "pending" : "complete";
    },
    async cancelOwnedRoom(groupId) {
      let pending = false;
      for (const threadId of host.roomThreads(groupId)) {
        if (!host.roomThreadOwned(groupId, threadId)) { pending = true; continue; }
        if (host.roomBusy(groupId, threadId)) pending = true;
        host.revokeInternalCapabilitiesForThread(threadId);
        try { await host.cancelRoomThread(groupId, threadId); } catch { pending = true; }
      }
      return pending ? "pending" : "complete";
    },
    cancelBotRoomTurns: host.cancelBotRoomTurns,
    activeRuns: host.activeRuns,
    async cancelRun(id) { await host.cancelRun(id); return "pending"; },
    revokeInternalCapabilitiesForThread: host.revokeInternalCapabilitiesForThread,
  };
}
