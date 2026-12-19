import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "./atomic.ts";
import { TEAM_LIBRARY_REPOSITORY } from "./team-library.ts";

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_RECORDS = 1024;
const MAX_WITHDRAWN_DIGESTS = 8192;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const claimSchema = z.object({ key: id, kind: id, allocatedId: id, resolved: z.boolean() }).strict();
const provenanceSchema = z.object({
  source: z.enum(["local", "repository", "organization", "preset", "backup", "registry"]),
  registryRepository: z.literal(TEAM_LIBRARY_REPOSITORY).optional(),
  repository: z.union([id, z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)]).optional(),
  commit: id.optional(), artifactDigest: digest.optional(),
  slug: id.optional(), release: id.optional(), publisher: z.enum(["verified", "unverified"]).optional(),
  organizationId: z.string().regex(/^[a-f0-9-]{36}$/).optional(),
  packageId: z.string().regex(/^[a-f0-9-]{36}$/).optional(),
  orgRef: z.string().regex(/^[a-z][a-z0-9-]{1,30}\/[a-z0-9][a-z0-9-]{0,79}$/).optional(),
  orgInstallScope: z.string().regex(/^[a-f0-9]{32}$/).optional(),
}).strict().refine((value) => value.source !== "registry" || (
  value.registryRepository === TEAM_LIBRARY_REPOSITORY && /^[a-f0-9]{40}$/.test(value.commit ?? "")
  && !!value.slug && !!value.release && !!value.artifactDigest && !value.publisher
));
const quarantineSchema = z.object({ reason: z.enum(["revoked", "malicious", "compromised"]), evidenceDigest: digest }).strict();
const identitySchema = z.object({
  receiptId: id, receiptDigest: digest, principal: id, idempotencyKey: id,
  provenance: provenanceSchema,
}).strict();
const sectionRevisionSchema = z.object({ epoch: z.string().uuid(), sequence: z.number().int().nonnegative().safe() }).strict();
const briefExpectationSchema = z.object({ section: z.string().min(1).max(60), digest, revision: sectionRevisionSchema.optional() }).strict();
const recordSchema = identitySchema.extend({
  operationId: z.string().uuid(), workspace: id,
  state: z.enum(["installing", "committed", "rollback-pending", "rolled-back"]),
  createdAt: z.number().int().positive().safe(), updatedAt: z.number().int().positive().safe(),
  claims: z.array(claimSchema).max(256),
  sectionBrief: briefExpectationSchema.optional(),
  result: z.array(z.object({ kind: id, id }).strict()).max(256).optional(),
  quarantine: quarantineSchema.optional(),
}).strict();
const fileSchema = z.object({ version: z.literal(1), workspace: id, records: z.array(recordSchema).max(MAX_RECORDS), withdrawnDigests: z.array(digest).max(MAX_WITHDRAWN_DIGESTS).optional(), withdrawalIntent: z.string().regex(/^[a-f0-9]{40}$/).optional() }).strict();

export type InstallIdentity = z.infer<typeof identitySchema>;
export type InstallClaim = Omit<z.infer<typeof claimSchema>, "resolved">;
export type InstallRecord = z.infer<typeof recordSchema>;
export type InstallQuarantine = z.infer<typeof quarantineSchema>;
type JournalFile = z.infer<typeof fileSchema>;
export type InstallJournalErrorCode = "invalid" | "unavailable" | "corrupt" | "conflict" | "capacity" | "state";
export class InstallJournalError extends Error {
  readonly code: InstallJournalErrorCode;
  constructor(code: InstallJournalErrorCode, cause?: unknown) {
    super(`Install journal: ${code}`, { cause });
    this.code = code;
  }
}

function validateFile(value: unknown, workspace: string): JournalFile {
  const parsed = fileSchema.safeParse(value);
  if (!parsed.success || parsed.data.workspace !== workspace) throw new InstallJournalError("corrupt");
  if (new Set(parsed.data.withdrawnDigests).size !== (parsed.data.withdrawnDigests?.length ?? 0)) throw new InstallJournalError("corrupt");
  const operations = new Set<string>(), receipts = new Set<string>(), bindings = new Set<string>(), owned = new Set<string>();
  for (const record of parsed.data.records) {
    const binding = JSON.stringify([record.principal, record.idempotencyKey]);
    if (record.workspace !== workspace || record.updatedAt < record.createdAt || operations.has(record.operationId)
      || receipts.has(record.receiptId) || bindings.has(binding)
      || (record.state === "committed") !== (record.result !== undefined)
      || (record.quarantine !== undefined && record.state !== "committed")
      || (record.state === "rolled-back" && record.claims.some((claim) => !claim.resolved))
      || ((record.state === "installing" || record.state === "committed") && record.claims.some((claim) => claim.resolved))) {
      throw new InstallJournalError("corrupt");
    }
    operations.add(record.operationId); receipts.add(record.receiptId); bindings.add(binding);
    const keys = new Set<string>();
    for (const claim of record.claims) {
      const target = JSON.stringify([claim.kind, claim.allocatedId]);
      const key = JSON.stringify([claim.kind, claim.key]);
      if (keys.has(key) || (record.state !== "rolled-back" && owned.has(target))) throw new InstallJournalError("corrupt");
      keys.add(key);
      if (record.state !== "rolled-back") owned.add(target);
    }
  }
  return parsed.data;
}

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new InstallJournalError("invalid");
  return parsed.data;
}

export class InstallJournal {
  private readonly path: string;
  private readonly workspace: string;
  private readonly liveDenials = new Map<string, { identity: string; evidence: InstallQuarantine }>();
  private readonly pendingDenials = new Set<string>();
  private readonly liveWithdrawnDigests = new Set<string>();
  private withdrawalOverflow = false;
  private freshWithdrawalIntent: string | undefined;
  private denialTimer: ReturnType<typeof setTimeout> | undefined;
  private denialDelay = 1000;
  private closed = false;
  constructor(path: string, workspace: string) {
    this.path = path;
    this.workspace = workspace;
    parseInput(id, workspace);
    if (typeof path !== "string" || !path) throw new InstallJournalError("invalid");
  }

  private load(): JournalFile {
    let fd: number;
    try { fd = openSync(this.path, "r"); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        try {
          if (statSync(dirname(this.path)).isDirectory()) return { version: 1, workspace: this.workspace, records: [] };
        } catch {
        }
      }
      throw new InstallJournalError("unavailable", error);
    }
    let text: string;
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new InstallJournalError("corrupt");
      const buffer = Buffer.alloc(stat.size + 1);
      const size = readSync(fd, buffer, 0, buffer.length, 0);
      if (size !== stat.size) throw new InstallJournalError("corrupt");
      text = buffer.subarray(0, size).toString("utf8");
    } catch (error) {
      if (error instanceof InstallJournalError) throw error;
      throw new InstallJournalError("unavailable", error);
    } finally { closeSync(fd); }
    try { return validateFile(JSON.parse(text), this.workspace); } catch (error) {
      if (error instanceof InstallJournalError) throw error;
      throw new InstallJournalError("corrupt", error);
    }
  }

  private save(file: JournalFile): void {
    const text = `${JSON.stringify(file, null, 2)}\n`;
    if (Buffer.byteLength(text) > MAX_BYTES) throw new InstallJournalError("capacity");
    try { writeFileAtomic(this.path, text, { mode: 0o600 }); } catch (error) { throw new InstallJournalError("unavailable", error); }
  }

  withdrawalIntent(): string | undefined { return this.load().withdrawalIntent; }

  beginWithdrawal(commit: string): boolean {
    const clean = parseInput(z.string().regex(/^[a-f0-9]{40}$/), commit);
    const file = this.load();
    if (file.withdrawalIntent) {
      if (file.withdrawalIntent !== clean) throw new InstallJournalError("state");
      return false;
    }
    file.withdrawalIntent = clean;
    this.save(file);
    this.freshWithdrawalIntent = clean;
    return true;
  }

  finishWithdrawal(commit: string): void {
    const file = this.load();
    if (file.withdrawalIntent !== commit) throw new InstallJournalError("state");
    delete file.withdrawalIntent;
    this.save(file);
    this.freshWithdrawalIntent = undefined;
  }

  failWithdrawal(): void { this.freshWithdrawalIntent = undefined; }

  private withdrawalPending(file: JournalFile): boolean {
    return !!file.withdrawalIntent && file.withdrawalIntent !== this.freshWithdrawalIntent;
  }

  isWithdrawnDigest(value: string): boolean {
    const clean = parseInput(digest, value);
    const file = this.load();
    if (this.withdrawalOverflow || this.liveWithdrawnDigests.has(clean) || file.withdrawnDigests?.includes(clean)) return true;
    if (this.withdrawalPending(file)) throw new InstallJournalError("unavailable");
    return false;
  }

  mergeWithdrawnDigests(values: string[]): void {
    const clean = parseInput(z.array(digest), values);
    for (const value of clean) {
      if (!this.liveWithdrawnDigests.has(value) && this.liveWithdrawnDigests.size >= MAX_WITHDRAWN_DIGESTS) {
        this.withdrawalOverflow = true;
        throw new InstallJournalError("capacity");
      }
      this.liveWithdrawnDigests.add(value);
    }
    if (this.withdrawalOverflow) throw new InstallJournalError("capacity");
    const file = this.load();
    const merged = new Set([...(file.withdrawnDigests ?? []), ...this.liveWithdrawnDigests]);
    if (merged.size > MAX_WITHDRAWN_DIGESTS) throw new InstallJournalError("capacity");
    if (merged.size !== (file.withdrawnDigests?.length ?? 0)) {
      file.withdrawnDigests = [...merged];
      this.save(file);
    }
    this.liveWithdrawnDigests.clear();
  }

  snapshot(): InstallRecord[] { return this.load().records; }
  get(operationId: string): InstallRecord | undefined { return this.snapshot().find((record) => record.operationId === operationId); }

  private denialIdentity(record: InstallRecord): string {
    const { operationId, workspace, receiptId, receiptDigest, principal, idempotencyKey, provenance } = record;
    return JSON.stringify({ operationId, workspace, receiptId, receiptDigest, principal, idempotencyKey, provenance });
  }

  availabilityRecord(operationId: string): InstallRecord | undefined {
    const file = this.load();
    const record = file.records.find((entry) => entry.operationId === operationId);
    const denial = this.liveDenials.get(operationId);
    if (record && denial && this.denialIdentity(record) === denial.identity && record.state === "committed") {
      return { ...record, quarantine: record.quarantine ?? denial.evidence };
    }
    if (record?.provenance.source === "registry" && !record.quarantine && this.withdrawalPending(file)) throw new InstallJournalError("unavailable");
    return record;
  }

  denyCommitted(expected: InstallRecord, evidence: InstallQuarantine): InstallRecord {
    const clean = parseInput(quarantineSchema, evidence);
    const supplied = parseInput(recordSchema, expected);
    const record = this.get(supplied.operationId);
    if (!record || record.state !== "committed" || supplied.state !== "committed" || this.denialIdentity(record) !== this.denialIdentity(supplied)) throw new InstallJournalError("state");
    if (!this.liveDenials.has(record.operationId)) this.liveDenials.set(record.operationId, { identity: this.denialIdentity(record), evidence: clean });
    return this.retryDenial(record.operationId);
  }

  retryDenial(operationId: string): InstallRecord {
    const denial = this.liveDenials.get(operationId);
    if (!denial) throw new InstallJournalError("state");
    try {
      const record = this.get(operationId);
      if (!record || record.state !== "committed" || this.denialIdentity(record) !== denial.identity) throw new InstallJournalError("state");
      const result = this.quarantine(operationId, denial.evidence);
      this.pendingDenials.delete(operationId);
      if (this.pendingDenials.size === 0) {
        if (this.denialTimer) clearTimeout(this.denialTimer);
        this.denialTimer = undefined;
        this.denialDelay = 1000;
      }
      return result;
    } catch (error) {
      this.pendingDenials.add(operationId);
      this.scheduleDenialRetry();
      throw error;
    }
  }

  private scheduleDenialRetry(): void {
    if (this.closed || this.denialTimer || this.pendingDenials.size === 0) return;
    this.denialTimer = setTimeout(() => {
      this.denialTimer = undefined;
      this.denialDelay = Math.min(this.denialDelay * 2, 60000);
      for (const operationId of this.pendingDenials) {
        try { this.retryDenial(operationId); } catch {}
      }
      this.scheduleDenialRetry();
    }, this.denialDelay);
    this.denialTimer.unref();
  }

  close(): void {
    this.closed = true;
    if (this.denialTimer) clearTimeout(this.denialTimer);
    this.denialTimer = undefined;
  }

  begin(identity: InstallIdentity, claims: InstallClaim[]): InstallRecord {
    return this.beginWithStatus(identity, claims).record;
  }

  beginWithStatus(identity: InstallIdentity, claims: InstallClaim[], workspace = this.workspace): { record: InstallRecord; created: boolean } {
    if (workspace !== this.workspace) throw new InstallJournalError("conflict");
    const clean = parseInput(identitySchema, identity);
    const requested = parseInput(z.array(claimSchema.omit({ resolved: true })).max(256), claims);
    const file = this.load();
    const existing = file.records.find((record) => record.receiptId === clean.receiptId
      || (record.principal === clean.principal && record.idempotencyKey === clean.idempotencyKey));
    if (existing) {
      const { receiptId, receiptDigest, principal, idempotencyKey, provenance } = existing;
      const oldIdentity = { receiptId, receiptDigest, principal, idempotencyKey, provenance };
      const oldClaims = existing.claims.map(({ key, kind, allocatedId }) => ({ key, kind, allocatedId }));
      if (JSON.stringify(oldIdentity) !== JSON.stringify(clean) || (requested.length > 0 && JSON.stringify(oldClaims) !== JSON.stringify(requested))) throw new InstallJournalError("conflict");
      return { record: existing, created: false };
    }
    if (file.records.length >= MAX_RECORDS) throw new InstallJournalError("capacity");
    const now = Date.now();
    const record: InstallRecord = { ...clean, operationId: randomUUID(), workspace: this.workspace, state: "installing", createdAt: now, updatedAt: now, claims: requested.map((claim) => ({ ...claim, resolved: false })) };
    file.records.push(record);
    try { validateFile(file, this.workspace); } catch { throw new InstallJournalError("conflict"); }
    this.save(file);
    return { record, created: true };
  }

  private update(operationId: string, change: (record: InstallRecord) => void): InstallRecord {
    parseInput(z.string().uuid(), operationId);
    const file = this.load();
    const record = file.records.find((item) => item.operationId === operationId);
    if (!record) throw new InstallJournalError("state");
    const before = JSON.stringify(record);
    change(record);
    if (JSON.stringify(record) !== before) {
      record.updatedAt = Math.max(Date.now(), record.updatedAt);
      try { validateFile(file, this.workspace); } catch { throw new InstallJournalError("conflict"); }
      this.save(file);
    }
    return record;
  }

  claim(operationId: string, input: InstallClaim): InstallRecord {
    const claim = parseInput(claimSchema.omit({ resolved: true }), input);
    return this.update(operationId, (record) => {
      if (record.state !== "installing") throw new InstallJournalError("state");
      const existing = record.claims.find((item) => item.kind === claim.kind && item.key === claim.key);
      if (existing) {
        if (existing.allocatedId !== claim.allocatedId) throw new InstallJournalError("conflict");
        return;
      }
      if (record.claims.length >= 256) throw new InstallJournalError("capacity");
      if (record.claims.some((item) => item.kind === claim.kind && item.allocatedId === claim.allocatedId)) throw new InstallJournalError("conflict");
      record.claims.push({ ...claim, resolved: false });
    });
  }

  commit(operationId: string, result: { kind: string; id: string }[]): InstallRecord {
    const clean = parseInput(z.array(z.object({ kind: id, id }).strict()).max(256), result);
    return this.update(operationId, (record) => {
      if (record.state === "committed") {
        if (JSON.stringify(record.result) !== JSON.stringify(clean)) throw new InstallJournalError("conflict");
        return;
      }
      if (record.state !== "installing") throw new InstallJournalError("state");
      record.state = "committed"; record.result = clean;
    });
  }

  quarantine(operationId: string, evidence: z.infer<typeof quarantineSchema>): InstallRecord {
    const clean = parseInput(quarantineSchema, evidence);
    return this.update(operationId, (record) => {
      if (record.state !== "committed") throw new InstallJournalError("state");
      if (!record.quarantine) record.quarantine = clean;
    });
  }

  rollbackPending(operationId: string): InstallRecord {
    return this.update(operationId, (record) => {
      if (record.state === "rollback-pending" || record.state === "rolled-back") return;
      if (record.state !== "installing") throw new InstallJournalError("state");
      record.state = "rollback-pending";
    });
  }

  resolveClaim(operationId: string, key: string, kind?: string): InstallRecord {
    parseInput(id, key);
    if (kind !== undefined) parseInput(id, kind);
    return this.update(operationId, (record) => {
      if (record.state !== "rollback-pending" && record.state !== "rolled-back") throw new InstallJournalError("state");
      const matches = record.claims.filter((item) => item.key === key && (kind === undefined || item.kind === kind));
      if (matches.length !== 1) throw new InstallJournalError("state");
      matches[0]!.resolved = true;
    });
  }

  rolledBack(operationId: string): InstallRecord {
    return this.update(operationId, (record) => {
      if (record.state === "rolled-back") return;
      if (record.state !== "rollback-pending" || record.claims.some((claim) => !claim.resolved)) throw new InstallJournalError("state");
      record.state = "rolled-back";
    });
  }
}
