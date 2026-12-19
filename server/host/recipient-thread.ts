import { commandReceipt, runCommand } from "../commands.ts";
import type { Store } from "../store.ts";
import type { RecipientThreadInput } from "./address-admission.ts";

export interface RecipientThreadDeps {
  store: Pick<Store, "workThread" | "createTask">;
  opener(sourceThreadId: string): string | null | undefined;
  starter(threadId: string, person: string): void;
  carryOutside(fromThreadId: string, toThreadId: string): void;
}

export function createRecipientThreads(deps: RecipientThreadDeps) {
  return ({ sourceThread, botId, anchor, validDestination, created }: RecipientThreadInput): string | null => {
    const standing = deps.store.workThread(botId, anchor.id, sourceThread, false, (task) => validDestination(task.threadId));
    if (standing) return standing.threadId;
    const opener = deps.opener(sourceThread);
    if (opener === null) return null;
    const made = deps.store.createTask(botId, undefined, false, undefined, undefined, undefined, undefined, undefined, (task) => {
      created(task.threadId);
      if (opener) deps.starter(task.threadId, opener);
    }, sourceThread);
    if (!made) return null;
    deps.carryOutside(sourceThread, made.threadId);
    return made.threadId;
  };
}

// The registry must be saved before the SQLite commit publishes a usable route. The receipt distinguishes a
// committed task from a registry entry left by a process stopped before that commit.
const creation = (threadId: string) => ({ kind: "address.thread", key: threadId });
export const keepRecipientThread = (threadId: string): void => { runCommand(creation(threadId), () => true); };

export function recipientThreadRecovery(store: Pick<Store, "bots" | "deleteTask">, forgetStarter: (threadId: string) => void) {
  const discard = (botId: string, threadId: string): void => {
    const { kind, key } = creation(threadId);
    if (commandReceipt(kind, key)) return;
    forgetStarter(threadId);
    store.deleteTask(botId, threadId);
  };
  for (const bot of store.bots) {
    for (const task of bot.tasks ?? []) if (task.addressSource) discard(bot.id, task.threadId);
  }
  return discard;
}
