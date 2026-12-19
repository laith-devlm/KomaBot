import type { InstallJournal } from "./install-journal.ts";
import { fetchVerifiedRegistryWithdrawals } from "./team-library.ts";
import { isRevokedEntry } from "./team-registry.ts";
import { retireRegistryWithdrawal, type RegistryWithdrawalRuntime } from "./registry-withdrawal-runtime.ts";

export type RegistryWithdrawalFeed = Awaited<ReturnType<typeof fetchVerifiedRegistryWithdrawals>>;
type Feed = RegistryWithdrawalFeed;
type Refresh = { feed: Feed; result: Awaited<ReturnType<typeof reconcileRegistryWithdrawalsWithRuntime>> };
const refreshes = new WeakMap<InstallJournal, Promise<Refresh>>();

async function refreshPinned(journal: InstallJournal, requestedCommit: string, fetcher: typeof fetch = fetch, runtime?: RegistryWithdrawalRuntime): Promise<Refresh> {
  const commit = requestedCommit.toLowerCase();
  const active = refreshes.get(journal);
  if (active) {
    const refreshed = await active;
    if (journal.withdrawalIntent() || refreshed.feed.commit !== commit) return refreshPinned(journal, commit, fetcher, runtime);
    return refreshed;
  }
  const refresh = (async () => {
    const pin = journal.withdrawalIntent() ?? commit;
    const fresh = journal.beginWithdrawal(pin);
    let feed: Feed;
    try { feed = await fetchVerifiedRegistryWithdrawals(pin, fetcher); }
    catch (error) {
      if (fresh) {
        try { journal.finishWithdrawal(pin); } catch { journal.failWithdrawal(); }
      }
      throw error;
    }
    try {
      const result = await reconcileRegistryWithdrawalsWithRuntime(journal, feed, runtime);
      if (result.retry.length || result.digestRetry) throw new Error("Withdrawal persistence pending");
      journal.finishWithdrawal(pin);
      if (result.pending.length) throw new Error("Withdrawal retirement pending");
      return { feed, result };
    } catch (error) {
      journal.failWithdrawal();
      throw error;
    }
  })();
  refreshes.set(journal, refresh);
  try {
    const refreshed = await refresh;
    if (refreshed.feed.commit !== commit) {
      refreshes.delete(journal);
      return refreshPinned(journal, commit, fetcher, runtime);
    }
    return refreshed;
  } finally { if (refreshes.get(journal) === refresh) refreshes.delete(journal); }
}

export async function refreshPinnedRegistryWithdrawals(journal: InstallJournal, commit: string, fetcher: typeof fetch = fetch, runtime?: RegistryWithdrawalRuntime): Promise<Feed> {
  return (await refreshPinned(journal, commit, fetcher, runtime)).feed;
}

export async function reconcilePinnedRegistryWithdrawals(journal: InstallJournal, commit: string, fetcher: typeof fetch = fetch, runtime?: RegistryWithdrawalRuntime) {
  const { result } = await refreshPinned(journal, commit, fetcher, runtime);
  if (runtime) return result;
  const { pending: _pending, ...withoutPending } = result;
  return withoutPending;
}

export async function reconcileRegistryWithdrawalsWithRuntime(journal: InstallJournal, feed: Awaited<ReturnType<typeof fetchVerifiedRegistryWithdrawals>>, runtime?: RegistryWithdrawalRuntime) {
  const result = reconcileRegistryWithdrawals(journal, feed);
  const pending: string[] = [];
  if (runtime) for (const operationId of result.matched) {
    if (await retireRegistryWithdrawal(journal, operationId, runtime) !== "complete") pending.push(operationId);
  }
  return { ...result, pending };
}

export function reconcileRegistryWithdrawals(journal: InstallJournal, feed: Awaited<ReturnType<typeof fetchVerifiedRegistryWithdrawals>>) {
  const result: { matched: string[]; persisted: string[]; retry: string[]; digestRetry: boolean } = { matched: [], persisted: [], retry: [], digestRetry: false };
  for (const record of journal.snapshot()) {
    const provenance = record.provenance;
    if (record.state !== "committed" || provenance.source !== "registry" || provenance.registryRepository !== feed.repository
      || !provenance.slug || !provenance.release || !provenance.artifactDigest
      || !isRevokedEntry({ slug: provenance.slug, version: provenance.release, sha256: { package: provenance.artifactDigest } }, feed.revoked)) continue;
    result.matched.push(record.operationId);
    try {
      journal.denyCommitted(record, { reason: "revoked", evidenceDigest: feed.evidenceDigest });
      result.persisted.push(record.operationId);
    } catch {
      result.retry.push(record.operationId);
    }
  }
  try { journal.mergeWithdrawnDigests(feed.withdrawnDigests); } catch { result.digestRetry = true; }
  return result;
}
