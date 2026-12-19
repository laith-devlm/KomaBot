import type { InstallJournal } from "./install-journal.ts";
import { createDurableImportTransactionRunner } from "./install-transaction-runner.ts";
import type { RegistryReviewConfig } from "./import-review.ts";
import type { RegistryWithdrawalRuntime } from "./registry-withdrawal-runtime.ts";
import { refreshPinnedRegistryWithdrawals, type RegistryWithdrawalFeed } from "./registry-withdrawal.ts";
import { resolveApprovedWithdrawalCommit } from "./team-library.ts";

export const APPROVED_COMMUNITY_REGISTRY_COMMIT = "70f52bf7a46e049e5dc4cf7ea3d4b08ecf384362";

export function createRegistryReviewConfig(approvedCommit: string | undefined, journal: InstallJournal, runtime: RegistryWithdrawalRuntime): RegistryReviewConfig | undefined {
  if (!approvedCommit) return undefined;
  const config: RegistryReviewConfig = { commit: approvedCommit, durableRunner: createDurableImportTransactionRunner(journal, runtime) };
  let active: Promise<RegistryWithdrawalFeed> | undefined;
  config.refreshWithdrawals = () => {
    if (active) return active;
    const refresh = (async () => {
      const commit = await resolveApprovedWithdrawalCommit(config.fetcher);
      return refreshPinnedRegistryWithdrawals(journal, commit, config.fetcher, runtime);
    })();
    active = refresh;
    void refresh.finally(() => { if (active === refresh) active = undefined; }).catch(() => {});
    return refresh;
  };
  config.refresh = () => config.refreshWithdrawals!().then(() => {});
  return config;
}
