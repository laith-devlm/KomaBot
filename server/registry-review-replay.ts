import { ImportReviewError, type ImportExecutionOutcome, type ImportExecutionRequest, type RegistryReviewConfig } from "./import-review.ts";

export function checkKnownWithdrawal(lookup: ((digest: string) => boolean) | undefined, source: string, digest: string | undefined): void {
  if (!lookup || !["file", "manifest", "github"].includes(source) || !digest) return;
  let withdrawn: boolean;
  try { withdrawn = lookup(digest); } catch {
    throw new ImportReviewError(503, "withdrawal_lookup_unavailable", "Known withdrawal verification is unavailable.");
  }
  if (withdrawn) throw new ImportReviewError(403, "artifact_withdrawn", "This artifact has been withdrawn.");
}

export async function checkRegistryConfirmation(config: RegistryReviewConfig, provenance: ImportExecutionRequest["provenance"]): Promise<void> {
  const identity = provenance.assurance === "unsigned-registry-verified" ? provenance.registry : undefined;
  if (!identity) throw new ImportReviewError(409, "registry_withdrawal_unavailable", "Registry withdrawal verification is unavailable.");
  let allowed: boolean;
  try {
    allowed = await registryRunner(config)!.checkRegistryWithdrawal(identity, config.withdrawalCommit ?? config.commit, config.fetcher, config.refreshWithdrawals);
  } catch {
    throw new ImportReviewError(503, "registry_withdrawal_unavailable", "Registry withdrawal verification is unavailable.");
  }
  if (!allowed) throw new ImportReviewError(403, "registry_withdrawn", "This registry release has been withdrawn.");
}

export function registryRunner(config?: RegistryReviewConfig) {
  return config && /^[a-f0-9]{40}$/i.test(config.commit ?? "") ? config.durableRunner : undefined;
}

export function replayRegistry(config: RegistryReviewConfig | undefined, binding: Pick<ImportExecutionRequest, "receiptId" | "planDigest" | "principal" | "workspaceId" | "idempotencyKey">): ImportExecutionOutcome | undefined {
  let references;
  try { references = binding.idempotencyKey && registryRunner(config)?.replayRegistry(binding); } catch {
    throw new ImportReviewError(503, "registry_withdrawal_unavailable", "Registry withdrawal verification is unavailable.");
  }
  if (!references) return undefined;
  return { status: 200, body: { bots: [], replayed: true, installedBotCount: references.filter(({ kind }) => kind === "bot").length } };
}
