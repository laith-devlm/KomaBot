import { createHash } from "node:crypto";
import { InstallJournal, InstallJournalError, type InstallClaim } from "./install-journal.ts";
import type { ImportExecutionOutcome, ImportExecutionRequest, ImportTransactionRunner } from "./import-review.ts";
import { TEAM_LIBRARY_REPOSITORY } from "./team-library.ts";
import { refreshPinnedRegistryWithdrawals, type RegistryWithdrawalFeed } from "./registry-withdrawal.ts";
import type { RegistryWithdrawalRuntime } from "./registry-withdrawal-runtime.ts";
import { isRevokedEntry } from "./team-registry.ts";

type RegistryArtifact = { repository: string; slug: string; release: string; sha256: string };

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function response(references: Array<{ kind: string; id: string }>): ImportExecutionOutcome {
  return { status: 200, body: { references }, references };
}

function matchesClaims(references: Array<{ kind: string; id: string }>, claims: readonly InstallClaim[]): boolean {
  const ids = new Set(references.map(({ kind, id }) => JSON.stringify([kind, id])));
  return ids.size === references.length && ids.size === claims.length
    && claims.every(({ kind, allocatedId }) => ids.has(JSON.stringify([kind, allocatedId])));
}

function hasRegistryDenial(journal: InstallJournal, identity: RegistryArtifact): boolean {
  return journal.snapshot().some((record) => {
    const p = record.provenance;
    return record.state === "committed" && p.source === "registry" && p.registryRepository === identity.repository
      && p.slug === identity.slug && p.release === identity.release && p.artifactDigest === identity.sha256
      && Boolean(journal.availabilityRecord(record.operationId)?.quarantine);
  });
}

export type DurableImportTransactionRunner = ImportTransactionRunner & {
  checkRegistryWithdrawal(identity: RegistryArtifact, commit: string, fetcher?: typeof fetch, refresh?: () => Promise<RegistryWithdrawalFeed>): Promise<boolean>;
  replayRegistry(binding: Pick<ImportExecutionRequest, "receiptId" | "planDigest" | "principal" | "workspaceId" | "idempotencyKey">): Array<{ kind: string; id: string }> | undefined;
};

export function createDurableImportTransactionRunner(journal: InstallJournal, withdrawalRuntime?: RegistryWithdrawalRuntime): DurableImportTransactionRunner {
  return {
    async checkRegistryWithdrawal(identity, commit, fetcher, refresh) {
      const feed = await (refresh ? refresh() : refreshPinnedRegistryWithdrawals(journal, commit, fetcher, withdrawalRuntime));
      if (identity.repository !== feed.repository) return false;
      if (isRevokedEntry({ slug: identity.slug, version: identity.release, sha256: { package: identity.sha256 } }, feed.revoked)) return false;
      return !journal.isWithdrawnDigest(identity.sha256) && !hasRegistryDenial(journal, identity);
    },
    replayRegistry(binding) {
      if (!binding.idempotencyKey) return undefined;
      const candidate = journal.snapshot().find((record) => record.receiptId === binding.receiptId);
      if (!candidate || candidate.workspace !== binding.workspaceId || candidate.receiptDigest !== binding.planDigest
        || candidate.principal !== hash([binding.principal, binding.workspaceId])
        || candidate.idempotencyKey !== hash([binding.principal, binding.workspaceId, ["key", binding.idempotencyKey]])
        || candidate.provenance.source !== "registry" || candidate.state !== "committed") return undefined;
      const record = journal.availabilityRecord(candidate.operationId);
      if (!record || record.quarantine
        || !record.result || !matchesClaims(record.result, record.claims)) return undefined;
      return record.result.map(({ kind, id }) => ({ kind, id }));
    },
    run(request: ImportExecutionRequest): ImportExecutionOutcome {
      if (!request.durableExecution) throw new InstallJournalError("state");
      const source = request.sourceKind === "org" ? "organization"
        : request.sourceKind === "github" ? "repository"
          : request.sourceKind === "registry" ? "registry"
            : request.sourceKind === "backup" ? "backup" : "local";
      const artifactDigest = request.provenance.sha256;
      const github = request.sourceKind === "github" && request.provenance.assurance === "source-only" ? request.provenance.github : undefined;
      const org = request.sourceKind === "org" && request.provenance.assurance === "org-verified" ? request.provenance.org : undefined;
      const registry = request.sourceKind === "registry" && request.provenance.assurance === "unsigned-registry-verified" ? request.provenance.registry : undefined;
      if (request.sourceKind === "registry" && (!registry || registry.repository !== TEAM_LIBRARY_REPOSITORY
        || registry.sha256 !== artifactDigest || registry.assurance !== "unsigned-registry-verified")) throw new InstallJournalError("invalid");
      if (registry && (journal.isWithdrawnDigest(registry.sha256) || hasRegistryDenial(journal, registry))) throw new InstallJournalError("state");
      const { record, created } = journal.beginWithStatus({
        receiptId: request.receiptId,
        receiptDigest: request.planDigest,
        principal: hash([request.principal, request.workspaceId]),
        idempotencyKey: hash([request.principal, request.workspaceId,
          request.idempotencyKey === undefined ? ["receipt", request.receiptId] : ["key", request.idempotencyKey]]),
        provenance: {
          source, ...(artifactDigest ? { artifactDigest } : {}),
          ...(github ? { repository: `${github.owner}/${github.repo}`, commit: github.commit } : {}),
          ...(registry ? { registryRepository: TEAM_LIBRARY_REPOSITORY, commit: registry.commit, slug: registry.slug, release: registry.release } : {}),
          ...(org ? { organizationId: org.organizationId, packageId: org.packageId, orgRef: org.ref, release: org.release, ...(request.orgInstallScope ? { orgInstallScope: request.orgInstallScope } : {}) } : {}),
        },
      }, [], request.workspaceId);
      const captureReplayGuard = () => {
        const committed = journal.availabilityRecord(record.operationId);
        if (!committed || committed.state !== "committed" || committed.quarantine || !committed.result) throw new InstallJournalError("state");
        const identity = JSON.stringify([committed.workspace, committed.receiptId, committed.receiptDigest, committed.principal, committed.idempotencyKey, committed.provenance, committed.result]);
        request.captureReplayGuard?.(() => {
          const current = journal.availabilityRecord(record.operationId);
          if (!current || current.state !== "committed" || current.quarantine || !current.result
            || JSON.stringify([current.workspace, current.receiptId, current.receiptDigest, current.principal, current.idempotencyKey, current.provenance, current.result]) !== identity) throw new InstallJournalError("state");
        });
      };
      if (!created) {
        const available = journal.availabilityRecord(record.operationId);
        if (record.state === "committed" && available?.state === "committed" && !available.quarantine && record.result) {
          captureReplayGuard();
          return response(record.result);
        }
        throw new InstallJournalError("state");
      }
      let outcome: ImportExecutionOutcome;
      try {
        outcome = request.execute({
          operationId: record.operationId,
          claim(kind, key, id) { journal.claim(record.operationId, { kind, key, allocatedId: id }); },
          readClaims() {
            const current = journal.get(record.operationId);
            if (!current) throw new InstallJournalError("state");
            return current.claims;
          },
        });
        if (outcome.status < 200 || outcome.status >= 300 || !Array.isArray(outcome.references)) throw new InstallJournalError("state");
        const claims = journal.get(record.operationId)?.claims;
        const refs = outcome.references;
        if (!claims || !matchesClaims(refs, claims)) {
          throw new InstallJournalError("state");
        }
        journal.commit(record.operationId, refs);
      } catch (error) {
        try { journal.rollbackPending(record.operationId); } catch {}
        throw error;
      }
      captureReplayGuard();
      const { afterCommit, ...result } = outcome;
      try { afterCommit?.(); } catch (error) { console.error("[install] Committed install notification failed", error); }
      return result;
    },
  };
}
