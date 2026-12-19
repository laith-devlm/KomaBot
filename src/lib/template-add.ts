import type { Routine } from "@/lib/routines";
import type { ImportReceipt, ServerImportReviewPreview } from "@/lib/team-import";
import { api, type Action, type Bot, type Group } from "@/state/store";

export interface AddedTemplate {
  bots: Bot[];
  installedBotCount?: number;
  group?: Group;
  groups?: Group[];
  routines?: Routine[];
  connections?: unknown[];
  presets?: unknown[];
  /** The first visible bot, now selected. */
  first?: Bot;
}

function makeIdempotencyKey(): string {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Confirms a human-reviewed server import receipt without silently preparing or refreshing it. */
export async function addTemplate(receipt: ImportReceipt, dispatch: (action: Action) => void, sourceKind?: ServerImportReviewPreview["sourceKind"]): Promise<AddedTemplate> {
  if (
    !receipt ||
    typeof receipt !== "object" ||
    typeof receipt.receiptId !== "string" ||
    !receipt.receiptId.trim() ||
    typeof receipt.planDigest !== "string" ||
    !receipt.planDigest.trim()
  ) {
    throw new Error("Preview the import before confirming it.");
  }

  const idempotencyKey = sourceKind === "registry" ? receipt.receiptId : makeIdempotencyKey();
  const response = (await api("/api/teams/import/confirm", {
    method: "POST",
    body: JSON.stringify({
      receiptId: receipt.receiptId,
      planDigest: receipt.planDigest,
      idempotencyKey,
    }),
  })) as AddedTemplate;
  for (const bot of response.bots) dispatch({ type: "botAdded", bot });
  for (const group of response.groups ?? []) dispatch({ type: "groupPatched", group });
  for (const routine of response.routines ?? []) dispatch({ type: "routinePatched", routine });
  const first = response.bots.find((bot) => !bot.hidden);
  if (first) dispatch({ type: "select", id: first.id });
  return { ...response, ...(first ? { first } : {}) };
}
