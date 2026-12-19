import { InstallJournalError, type InstallClaim, type InstallJournal, type InstallJournalErrorCode } from "./install-journal.ts";

export type InstallPresence =
  | { status: "absent" }
  | { status: "present"; owner: "install" | "other" | "unknown" }
  | { status: "unknown"; reason: "unavailable" | "unsupported" | "unloaded" | "unreadable" };

export type RecoveryIssue = {
  operationId: string;
  claim?: InstallClaim;
  reason: "present-owned" | "present-other" | "present-unknown" | "unavailable" | "unsupported" | "unloaded" | "unreadable" | "presence-failed" | "invalid-presence" | "journal-failed";
  journalCode?: InstallJournalErrorCode;
};

export type RecoveryResult =
  | { status: "journal-read-failed"; code: InstallJournalErrorCode | "unexpected" }
  | { status: "completed"; issues: RecoveryIssue[] };

function journalIssue(operationId: string, error: unknown, claim?: InstallClaim): RecoveryIssue {
  return { operationId, ...(claim ? { claim } : {}), reason: "journal-failed", ...(error instanceof InstallJournalError ? { journalCode: error.code } : {}) };
}

// Call only while installation and resource mutation are quiescent; absence must be authoritative.
export async function recoverInstallJournal(
  journal: InstallJournal,
  presence: (claim: InstallClaim) => InstallPresence | Promise<InstallPresence>,
): Promise<RecoveryResult> {
  let records;
  try { records = journal.snapshot(); } catch (error) {
    return { status: "journal-read-failed", code: error instanceof InstallJournalError ? error.code : "unexpected" };
  }
  const issues: RecoveryIssue[] = [];
  for (const initial of records) {
    if (initial.state === "committed" || initial.state === "rolled-back") continue;
    let record = initial;
    if (record.state === "installing") {
      try { record = journal.rollbackPending(record.operationId); } catch (error) {
        issues.push(journalIssue(record.operationId, error));
        continue;
      }
    }
    for (const item of record.claims) {
      if (item.resolved) continue;
      const claim = { key: item.key, kind: item.kind, allocatedId: item.allocatedId };
      let result: InstallPresence;
      try { result = await presence(claim); } catch {
        issues.push({ operationId: record.operationId, claim, reason: "presence-failed" });
        continue;
      }
      if (result?.status === "absent") {
        try { record = journal.resolveClaim(record.operationId, claim.key, claim.kind); } catch (error) {
          issues.push(journalIssue(record.operationId, error, claim));
        }
      } else if (result?.status === "present" && (result.owner === "install" || result.owner === "other" || result.owner === "unknown")) {
        issues.push({ operationId: record.operationId, claim, reason: `present-${result.owner === "install" ? "owned" : result.owner}` });
      } else if (result?.status === "unknown" && (result.reason === "unavailable" || result.reason === "unsupported" || result.reason === "unloaded" || result.reason === "unreadable")) {
        issues.push({ operationId: record.operationId, claim, reason: result.reason });
      } else {
        issues.push({ operationId: record.operationId, claim, reason: "invalid-presence" });
      }
    }
    if (record.claims.every((claim) => claim.resolved)) {
      try { journal.rolledBack(record.operationId); } catch (error) { issues.push(journalIssue(record.operationId, error)); }
    }
  }
  return { status: "completed", issues };
}
