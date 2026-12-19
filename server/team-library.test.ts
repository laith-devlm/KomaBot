import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as atomic from "./atomic.ts";
import { InstallJournal } from "./install-journal.ts";
import { reconcilePinnedRegistryWithdrawals } from "./registry-withdrawal.ts";
import { createDurableImportTransactionRunner } from "./install-transaction-runner.ts";
import { createRegistryReviewConfig } from "./registry-withdrawal-host.ts";
import { checkRegistryConfirmation } from "./registry-review-replay.ts";
import type { RegistryWithdrawalRuntime } from "./registry-withdrawal-runtime.ts";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { parsePackageDocument } from "../shared/package-format.ts";
import { ImportReviewManager, type ConfirmDeps } from "./import-review.ts";
import { renderBotPackageMarkdown } from "./bot-package.ts";
import {
  TEAM_LIBRARY_REPOSITORY,
  fetchGithubTeam,
  fetchLibraryTeam,
  fetchTeamCatalog,
  fetchVerifiedRegistryPackage,
  githubManifestUrls,
  libraryTeamRoles,
  parseTeamCatalog,
} from "./team-library.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");
const PINNED_SHA = "e".repeat(40);
const RAW_ROOT = `https://raw.githubusercontent.com/laith-devlm/komabot-teams/${PINNED_SHA}`;
const sha = (text: string | Uint8Array): string => createHash("sha256").update(text).digest("hex");

function buildVerifiedFixtureRegistry() {
  const fullTeam = parsePackageDocument(JSON.parse(readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8")));
  const skillMd = fullTeam.package.skills!.entries[0]!.instructions;
  const engDoc = {
    format: "komabot.package" as const,
    version: 1 as const,
    package: {
      id: "engineering",
      release: "1.0.0",
      name: "Engineering Team",
      tagline: "Plan and ship software.",
      summary: "Plan and ship software cleanly.",
      category: "Engineering",
      author: { name: "KomaBot Teams", github: "laith-devlm" },
      license: "Apache-2.0",
      outcomes: ["Ship clean changes."],
      setupMinutes: 5,
      requirements: { apps: [{ slug: "github", label: "GitHub", reason: "Read repositories." }], capabilities: [] },
      agents: [
        {
          key: "lead",
          name: "Ada",
          title: "Tech Lead",
          description: "Coordinates the work",
          appearance: { color: "purple" as const },
          skills: ["pricing-policy"],
        },
      ],
      chiefOfStaff: "lead",
      skills: {
        version: 1 as const,
        entries: [{ ...fullTeam.package.skills!.entries[0]!, instructions: skillMd }],
      },
    },
  };
  const engMd = renderBotPackageMarkdown(engDoc);
  const engManifest = JSON.stringify({
    format: "komabot.team",
    version: 2,
    team: {
      name: "Engineering",
      members: [
        {
          key: "lead",
          name: "Ada",
          title: "Tech Lead",
          description: "Coordinates the work",
          appearance: { color: "purple" },
        },
      ],
    },
  });

  const communityDoc = {
    format: "komabot.package" as const,
    version: 1 as const,
    package: {
      id: "partner-desk",
      release: "1.2.0",
      name: "Partner Desk",
      tagline: "Partner outreach desk.",
      summary: "Handle partner outreach.",
      category: "Sales",
      author: { name: "Acme Contributor", github: "acme-dev" },
      license: "Apache-2.0",
      outcomes: ["Manage partner requests."],
      setupMinutes: 5,
      requirements: { apps: [], capabilities: [] },
      agents: [
        {
          key: "scout",
          name: "Sam",
          title: "Partner Scout",
          description: "Researches partners.",
          appearance: { color: "cyan" as const },
        },
      ],
      chiefOfStaff: "scout",
    },
  };
  const communityMd = renderBotPackageMarkdown(communityDoc);
  const communityManifest = JSON.stringify({
    format: "komabot.team",
    version: 2,
    team: {
      name: "Partner Desk",
      members: [
        {
          key: "scout",
          name: "Sam",
          title: "Partner Scout",
          description: "Researches partners.",
          appearance: { color: "cyan" },
        },
      ],
    },
  });

  const engPkgSha = sha(engMd);
  const engManSha = sha(engManifest);
  const commPkgSha = sha(communityMd);
  const commManSha = sha(communityManifest);

  const catalog = {
    format: "komabot.catalog",
    version: 1,
    teams: [
      {
        slug: "engineering",
        version: "1.0.0",
        tier: "official",
        name: "Engineering Team",
        summary: "Plan and ship software.",
        category: "Engineering",
        package: "packages/engineering.md",
        manifest: "teams/engineering/team.komateam.json",
        readme: "teams/engineering/README.md",
        members: 1,
        skills: ["teams/engineering/skills/pricing-policy/SKILL.md"],
        requires: { apps: ["GitHub"] },
        author: { name: "KomaBot Teams", github: "laith-devlm" },
        sha256: { package: engPkgSha, manifest: engManSha },
      },
      {
        slug: "partner-desk",
        version: "1.2.0",
        tier: "community",
        name: "Partner Desk",
        summary: "Partner outreach desk.",
        category: "Sales",
        package: "packages/partner-desk.md",
        manifest: "teams/partner-desk/team.komateam.json",
        readme: "teams/partner-desk/README.md",
        members: 1,
        skills: [],
        requires: { apps: [] },
        author: { name: "Acme Contributor", github: "acme-dev" },
        sha256: { package: commPkgSha, manifest: commManSha },
      },
    ],
  };
  const official = {
    format: "komabot.registry",
    version: 1,
    maintainers: ["laith-devlm"],
    official: ["engineering"],
    featured: [],
  };
  const revoked = { format: "komabot.revoked", version: 1, revoked: [] as Array<Record<string, unknown>> };
  const releases = {
    format: "komabot.releases",
    version: 1,
    releases: [
      { slug: "engineering", release: "1.0.0", package: engPkgSha, manifest: engManSha },
      { slug: "partner-desk", release: "1.2.0", package: commPkgSha, manifest: commManSha },
    ],
  };

  return { catalog, official, revoked, releases, engMd, communityMd };
}

function response(value: unknown, status = 200): Response {
  return new Response(typeof value === "string" ? value : JSON.stringify(value), {
    status,
    headers: { "content-type": typeof value === "string" ? "text/markdown" : "application/json" },
  });
}

function makeRegistryFetcher(
  overrides: Partial<ReturnType<typeof buildVerifiedFixtureRegistry>> = {},
) {
  const reg = { ...buildVerifiedFixtureRegistry(), ...overrides };
  return vi.fn(async (url: string | URL | Request) => {
    const target = String(url);
    if (target === "https://api.github.com/repos/laith-devlm/komabot-teams/commits/HEAD") {
      return new Response(PINNED_SHA, { status: 200 });
    }
    if (target === `${RAW_ROOT}/catalog.json`) return response(reg.catalog);
    if (target === `${RAW_ROOT}/registry/official.json`) return response(reg.official);
    if (target === `${RAW_ROOT}/registry/revoked.json`) return response(reg.revoked);
    if (target === `${RAW_ROOT}/registry/releases.json`) return response(reg.releases);
    if (target === `${RAW_ROOT}/packages/engineering.md`) return response(reg.engMd);
    if (target === `${RAW_ROOT}/packages/partner-desk.md`) return response(reg.communityMd);
    return response({}, 404);
  }) as unknown as typeof fetch;
}

describe("team library", () => {
  it("shares host refresh evidence with concurrent confirmation and retains withdrawals across new commits", async () => {
    const dir = mkdtempSync(join(tmpdir(), "registry-shared-refresh-"));
    const journal = new InstallJournal(join(dir, "journal.json"), "ws");
    try {
      const fixture = buildVerifiedFixtureRegistry();
      const digest = fixture.releases.releases[0]!.package;
      const revoked = { format: "komabot.revoked", version: 1, revoked: [{ slug: "engineering", release: "1.0.0", sha256: digest, reason: "compromised", date: "2026-12-01" }] };
      const first = makeRegistryFetcher({ revoked });
      const second = makeRegistryFetcher();
      const newer = "f".repeat(40);
      const base = "https://api.github.com/repos/laith-devlm/KomaBot-teams/git";
      let current = PINNED_SHA;
      const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url);
        if (target === `${base}/ref/heads/main`) return response({ ref: "refs/heads/main", url: `${base}/refs/heads/main`, object: { type: "commit", sha: current, url: `${base}/commits/${current}` } });
        return (current === PINNED_SHA ? first : second)(target.replace(newer, PINNED_SHA), init);
      }) as typeof fetch;
      const config = createRegistryReviewConfig(PINNED_SHA, journal, {} as RegistryWithdrawalRuntime)!;
      config.fetcher = fetcher;
      const identity = { repository: TEAM_LIBRARY_REPOSITORY, slug: "partner-desk", release: "1.2.0", sha256: fixture.releases.releases[1]!.package, commit: PINNED_SHA, assurance: "unsigned-registry-verified" as const };
      await Promise.all([config.refresh!(), checkRegistryConfirmation(config, { trust: "file", assurance: "unsigned-registry-verified", sourceLabel: "fixture", sha256: identity.sha256, registry: identity })]);
      expect(vi.mocked(fetcher).mock.calls.filter(([url]) => String(url) === `${base}/ref/heads/main`)).toHaveLength(1);
      expect(vi.mocked(first).mock.calls.filter(([url]) => String(url).endsWith("/registry/revoked.json"))).toHaveLength(1);
      expect(journal.isWithdrawnDigest(digest)).toBe(true);
      current = newer;
      const feed = await config.refreshWithdrawals!();
      expect(feed.commit).toBe(newer);
      expect(journal.isWithdrawnDigest(digest)).toBe(true);
      expect(vi.mocked(fetcher).mock.calls.filter(([url]) => String(url) === `${base}/ref/heads/main`)).toHaveLength(2);
    } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("reconciles pinned withdrawal evidence only against matching committed registry provenance", async () => {
    const fixture = buildVerifiedFixtureRegistry();
    const digest = sha(fixture.engMd);
    const revoked = { format: "komabot.revoked", version: 1, revoked: [{ slug: "engineering", release: "1.0.0", sha256: digest, reason: "compromised", date: "2026-12-01" }] };
    const fetcher = makeRegistryFetcher({ revoked });
    const dir = mkdtempSync(join(tmpdir(), "registry-withdrawal-"));
    const path = join(dir, "journal.json");
    const journal = new InstallJournal(path, "workspace");
    try {
      const add = (key: string, provenance: Parameters<InstallJournal["begin"]>[0]["provenance"], commit = true) => {
        const record = journal.begin({ receiptId: key, receiptDigest: "a".repeat(64), principal: "user", idempotencyKey: key, provenance }, []);
        return commit ? journal.commit(record.operationId, [{ kind: "bot", id: key }]) : record;
      };
      const base = { source: "registry", registryRepository: TEAM_LIBRARY_REPOSITORY, commit: PINNED_SHA, slug: "engineering", release: "1.0.0", artifactDigest: digest } satisfies Parameters<InstallJournal["begin"]>[0]["provenance"];
      const match = add("match", base);
      const wrongDigest = add("wrong-digest", { ...base, artifactDigest: "f".repeat(64) });
      const wrongRelease = add("wrong-release", { ...base, release: "2.0.0" });
      const unrelated = add("unrelated", { ...base, slug: "partner-desk" });
      const local = add("local", { source: "local", artifactDigest: digest });
      const pending = add("pending", base, false);
      const originalWrite = atomic.writeFileAtomic;
      let writes = 0;
      const write = vi.spyOn(atomic, "writeFileAtomic").mockImplementation((...args) => {
        if (++writes === 2) throw new Error("disk");
        return originalWrite(...args);
      });
      try {
        await expect(reconcilePinnedRegistryWithdrawals(journal, PINNED_SHA, fetcher)).rejects.toThrow();
        expect(journal.availabilityRecord(match.operationId)?.quarantine?.reason).toBe("revoked");
        expect(journal.get(match.operationId)?.quarantine).toBeUndefined();
        expect(() => journal.availabilityRecord(wrongDigest.operationId)).toThrow();
        expect(journal.availabilityRecord(local.operationId)).toBeDefined();
        const reopened = new InstallJournal(path, "workspace");
        try {
          expect(() => reopened.availabilityRecord(match.operationId)).toThrow();
          expect(() => reopened.isWithdrawnDigest("f".repeat(64))).toThrow();
          await expect(createDurableImportTransactionRunner(reopened).checkRegistryWithdrawal({ repository: TEAM_LIBRARY_REPOSITORY, slug: "engineering", release: "1.0.0", sha256: digest }, PINNED_SHA, vi.fn(async () => { throw new Error("offline"); }) as typeof fetch)).rejects.toThrow();
          expect(reopened.withdrawalIntent()).toBe(PINNED_SHA);
        } finally { reopened.close(); }
      } finally { write.mockRestore(); }
      journal.retryDenial(match.operationId);
      expect(await reconcilePinnedRegistryWithdrawals(journal, PINNED_SHA, fetcher)).toEqual({ matched: [match.operationId], persisted: [match.operationId], retry: [], digestRetry: false });
      const reopened = new InstallJournal(path, "workspace");
      expect(reopened.get(match.operationId)).toMatchObject({ result: [{ kind: "bot", id: "match" }], quarantine: { reason: "revoked", evidenceDigest: sha(JSON.stringify(revoked)) } });
      for (const record of [wrongDigest, wrongRelease, unrelated, local, pending]) expect(reopened.get(record.operationId)?.quarantine).toBeUndefined();
      await expect(fetchTeamCatalog(fetcher, { commit: PINNED_SHA })).rejects.toThrow(/revoked/);
      await expect(fetchVerifiedRegistryPackage("engineering", PINNED_SHA, fetcher)).rejects.toThrow(/revoked/);
      const releases = { ...fixture.releases, releases: [] };
      await expect(reconcilePinnedRegistryWithdrawals(journal, PINNED_SHA, makeRegistryFetcher({ revoked, releases }))).rejects.toThrow(/absent from registry\/releases/);
    } finally {
      journal.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("retains a live digest denial and reports a failed write until reconciliation retries", async () => {
    const row = buildVerifiedFixtureRegistry().releases.releases[0]!;
    const revoked = { format: "komabot.revoked", version: 1, revoked: [{ slug: row.slug, release: row.release, reason: "compromised", date: "2026-12-01" }] };
    const dir = mkdtempSync(join(tmpdir(), "registry-digest-failure-"));
    const path = join(dir, "journal.json");
    const journal = new InstallJournal(path, "workspace");
    try {
      const originalWrite = atomic.writeFileAtomic;
      let writes = 0;
      const write = vi.spyOn(atomic, "writeFileAtomic").mockImplementation((...args) => {
        if (++writes === 2) throw new Error("disk");
        return originalWrite(...args);
      });
      try {
        await expect(reconcilePinnedRegistryWithdrawals(journal, PINNED_SHA, makeRegistryFetcher({ revoked }))).rejects.toThrow();
        expect(journal.isWithdrawnDigest(row.package)).toBe(true);
      } finally { write.mockRestore(); }
      journal.close();
      const recovery = new InstallJournal(path, "workspace");
      const newer = "b".repeat(40);
      const oldFeed = makeRegistryFetcher({ revoked }), newFeed = makeRegistryFetcher();
      const pins: string[] = [];
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const pin = url.includes(newer) ? newer : PINNED_SHA;
        pins.push(pin);
        return (pin === newer ? newFeed : oldFeed)(url.replace(newer, PINNED_SHA), init);
      }) as typeof fetch;
      try {
        const identity = { repository: TEAM_LIBRARY_REPOSITORY, slug: row.slug, release: row.release, sha256: row.package };
        expect(await createDurableImportTransactionRunner(recovery).checkRegistryWithdrawal(identity, newer, fetcher)).toBe(false);
        expect(pins.indexOf(PINNED_SHA)).toBeLessThan(pins.indexOf(newer));
        expect(recovery.withdrawalIntent()).toBeUndefined();
      } finally { recovery.close(); }
      const reopened = new InstallJournal(path, "workspace");
      try { expect(reopened.isWithdrawnDigest(row.package)).toBe(true); } finally { reopened.close(); }
    } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("refuses reads when intent storage fails and shares overlapping confirmations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "registry-preflight-"));
    const journal = new InstallJournal(join(dir, "journal.json"), "workspace");
    const fetcher = makeRegistryFetcher();
    const identity = { repository: TEAM_LIBRARY_REPOSITORY, slug: "engineering", release: "1.0.0", sha256: sha(buildVerifiedFixtureRegistry().engMd) };
    const runner = createDurableImportTransactionRunner(journal);
    try {
      const write = vi.spyOn(atomic, "writeFileAtomic").mockImplementationOnce(() => { throw new Error("disk"); });
      try {
        await expect(runner.checkRegistryWithdrawal(identity, PINNED_SHA, fetcher)).rejects.toThrow();
        expect(fetcher).not.toHaveBeenCalled();
      } finally { write.mockRestore(); }
      expect(await Promise.all([runner.checkRegistryWithdrawal(identity, PINNED_SHA, fetcher), runner.checkRegistryWithdrawal(identity, PINNED_SHA, fetcher)])).toEqual([true, true]);
      expect(journal.withdrawalIntent()).toBeUndefined();
      expect(vi.mocked(fetcher).mock.calls.length).toBe(4);
    } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("retains verified withdrawn ledger digests without an installed copy across feed omission and reopen", async () => {
    const fixture = buildVerifiedFixtureRegistry();
    const row = fixture.releases.releases.find((entry) => entry.slug === "engineering")!;
    const revoked = { format: "komabot.revoked", version: 1, revoked: [{ slug: row.slug, release: row.release, sha256: row.package, reason: "compromised", date: "2026-12-01" }] };
    const dir = mkdtempSync(join(tmpdir(), "registry-digests-"));
    const path = join(dir, "journal.json");
    const journal = new InstallJournal(path, "workspace");
    try {
      expect((await reconcilePinnedRegistryWithdrawals(journal, PINNED_SHA, makeRegistryFetcher({ revoked }))).digestRetry).toBe(false);
      journal.close();
      const reopened = new InstallJournal(path, "workspace");
      try {
        const runner = createDurableImportTransactionRunner(reopened);
        const identity = { repository: TEAM_LIBRARY_REPOSITORY, slug: row.slug, release: row.release, sha256: row.package };
        expect(await runner.checkRegistryWithdrawal(identity, PINNED_SHA, makeRegistryFetcher())).toBe(false);
        expect(reopened.isWithdrawnDigest(row.manifest)).toBe(true);
        expect(reopened.isWithdrawnDigest("f".repeat(64))).toBe(false);
      } finally { reopened.close(); }
    } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("refuses known withdrawn ordinary artifacts at prepare and confirmation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "known-artifact-"));
    const journal = new InstallJournal(join(dir, "journal.json"), "workspace");
    try {
      const raw = readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8");
      const heldRaw = `${raw} `;
      const unrelated = `${raw}  `;
      const run = vi.fn(() => ({ status: 200, body: {} }));
      const manager = new ImportReviewManager({ isWithdrawnDigest: (digest) => journal.isWithdrawnDigest(digest), transactionRunner: { run } });
      const auth = { kind: "loopback", scopes: [] } as const;
      const deps = { store: {} as never, routines: null, orgLibrary: null, broadcast: () => {}, publicBot: (b: any) => b, publicGroupState: (g: any) => g, groupWithThread: (g: any) => g, defaultSelection: async () => ({ instanceId: "i", model: "m" }), packageImportDeps: () => ({} as never) };
      journal.mergeWithdrawnDigests([sha(raw)]);
      await expect(manager.prepare(auth, "workspace", { source: "file", content: raw }, null)).rejects.toMatchObject({ code: "artifact_withdrawn" });
      const held = await manager.prepare(auth, "workspace", { source: "file", content: heldRaw }, null);
      journal.mergeWithdrawnDigests([sha(heldRaw)]);
      await expect(manager.confirm(auth, "workspace", { receiptId: held.receiptId, planDigest: held.planDigest }, deps)).rejects.toMatchObject({ code: "artifact_withdrawn" });
      expect(run).not.toHaveBeenCalled();
      const allowed = await manager.prepare(auth, "workspace", { source: "file", content: unrelated }, null);
      const confirm = { receiptId: allowed.receiptId, planDigest: allowed.planDigest, idempotencyKey: "allowed" };
      expect((await manager.confirm(auth, "workspace", confirm, deps)).status).toBe(200);
      journal.mergeWithdrawnDigests([sha(unrelated)]);
      await expect(manager.confirm(auth, "workspace", confirm, deps)).rejects.toMatchObject({ code: "artifact_withdrawn" });
      const raceRaw = `${raw}   `;
      const race = await manager.prepare(auth, "workspace", { source: "file", content: raceRaw }, null);
      await expect(manager.confirm(auth, "workspace", { receiptId: race.receiptId, planDigest: race.planDigest }, { ...deps, defaultSelection: async () => { journal.mergeWithdrawnDigests([sha(raceRaw)]); return { instanceId: "i", model: "m" }; } })).rejects.toMatchObject({ code: "artifact_withdrawn" });
      expect(run).toHaveBeenCalledTimes(1);
      const unavailable = new ImportReviewManager({ isWithdrawnDigest: () => { throw new Error("unavailable"); } });
      await expect(unavailable.prepare(auth, "workspace", { source: "file", content: raw }, null)).rejects.toMatchObject({ status: 503, code: "withdrawal_lookup_unavailable" });
    } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("rechecks a held registry receipt against the separately approved withdrawal feed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "registry-confirm-withdrawal-"));
    const journal = new InstallJournal(join(dir, "journal.json"), "workspace");
    try {
      const fixture = buildVerifiedFixtureRegistry();
      const digest = sha(fixture.communityMd);
      const provenance = { source: "registry", registryRepository: TEAM_LIBRARY_REPOSITORY, commit: PINNED_SHA, slug: "partner-desk", release: "1.2.0", artifactDigest: digest } as const;
      const existing = journal.begin({ receiptId: "existing", receiptDigest: "a".repeat(64), principal: "user", idempotencyKey: "existing", provenance }, []);
      journal.commit(existing.operationId, [{ kind: "bot", id: "existing" }]);
      const approved = "d".repeat(40);
      const revoked = { format: "komabot.revoked", version: 1, revoked: [{ slug: "partner-desk", release: "1.2.0", sha256: digest, reason: "compromised", date: "2026-12-01" }] };
      const normal = makeRegistryFetcher();
      const withdrawal = makeRegistryFetcher({ revoked });
      const fetcher: typeof fetch = (input, init) => String(input).includes(approved)
        ? withdrawal(String(input).replace(approved, PINNED_SHA), init) : normal(input, init);
      const durable = createDurableImportTransactionRunner(journal);
      const run = vi.spyOn(durable, "run");
      const manager = new ImportReviewManager({ registry: { commit: PINNED_SHA, withdrawalCommit: approved, fetcher, durableRunner: durable } });
      const auth = { kind: "loopback", scopes: [] } as const;
      const preview = await manager.prepare(auth, "workspace", { source: "registry", slug: "partner-desk" }, null);
      const deps = { store: {} as never, routines: null, orgLibrary: null, broadcast: () => {}, publicBot: (b: any) => b, publicGroupState: (g: any) => g, groupWithThread: (g: any) => g, defaultSelection: async () => ({ instanceId: "i", model: "m" }), packageImportDeps: () => ({} as never) };
      await expect(manager.confirm(auth, "workspace", { receiptId: preview.receiptId, planDigest: preview.planDigest, idempotencyKey: "key" }, deps)).rejects.toMatchObject({ code: "registry_withdrawn" });
      expect(run).not.toHaveBeenCalled();
      expect(journal.snapshot()).toHaveLength(1);
      expect(journal.get(existing.operationId)?.quarantine?.reason).toBe("revoked");
      expect(await durable.checkRegistryWithdrawal({ repository: TEAM_LIBRARY_REPOSITORY, slug: "partner-desk", release: "1.2.0", sha256: digest }, PINNED_SHA, normal)).toBe(false);
    } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it("holds verified registry receipts without writes and refuses confirmation", async () => {
    const fetcher = makeRegistryFetcher();
    const run = vi.fn();
    const manager = new ImportReviewManager({ registry: { commit: PINNED_SHA, fetcher }, transactionRunner: { run } });
    const auth = { kind: "loopback", scopes: [] } as const;
    const preview = await manager.prepare(auth, "workspace", { source: "registry", slug: "partner-desk" }, null);
    expect(preview).toMatchObject({ sourceKind: "registry", provenance: { assurance: "unsigned-registry-verified", registry: { slug: "partner-desk", commit: PINNED_SHA } } });
    expect(run).not.toHaveBeenCalled();
    await expect(manager.confirm(auth, "workspace", { receiptId: preview.receiptId, planDigest: preview.planDigest }, {} as ConfirmDeps)).rejects.toMatchObject({ code: "community_registry_disabled" });
    expect(run).not.toHaveBeenCalled();
    await expect(new ImportReviewManager().prepare(auth, "workspace", { source: "registry", slug: "partner-desk" }, null)).rejects.toMatchObject({ code: "community_registry_disabled" });
    await expect(manager.prepare(auth, "workspace", { source: "registry", slug: "engineering" }, null)).rejects.toMatchObject({ code: "registry_unsupported_package" });
    const untouched = makeRegistryFetcher();
    await expect(fetchVerifiedRegistryPackage("engineering", undefined as unknown as string, untouched)).rejects.toThrow(/40-character/);
    expect(untouched).not.toHaveBeenCalled();
  });
  it("confirms and replays registry installs only through the injected journal runner", async () => {
    const dir = mkdtempSync(join(tmpdir(), "registry-review-"));
    try {
      const path = join(dir, "journal.json");
      const durable = createDurableImportTransactionRunner(new InstallJournal(path, "workspace"));
      const execute = vi.fn((context?: { claim: (kind: string, key: string, id: string) => void }) => {
        context?.claim("bot", "scout", "bot-1");
        return { status: 200, body: { bots: [{ id: "bot-1", private: "content" }] }, references: [{ kind: "bot", id: "bot-1" }] };
      });
      const runner = { ...durable, run: (request: Parameters<typeof durable.run>[0]) => durable.run({ ...request, execute }) };
      const registry = { commit: PINNED_SHA, fetcher: makeRegistryFetcher(), durableRunner: runner };
      const manager = new ImportReviewManager({ registry });
      const auth = { kind: "loopback", scopes: [] } as const;
      const preview = await manager.prepare(auth, "workspace", { source: "registry", slug: "partner-desk" }, null);
      const body = { receiptId: preview.receiptId, planDigest: preview.planDigest, idempotencyKey: "key" };
      const deps = { store: {} as never, routines: null, orgLibrary: null, broadcast: () => {}, publicBot: (b: any) => b, publicGroupState: (g: any) => g, groupWithThread: (g: any) => g, defaultSelection: async () => ({ instanceId: "i", model: "m" }), packageImportDeps: () => ({} as never) };
      await expect(manager.confirm(auth, "workspace", { ...body, idempotencyKey: undefined }, deps)).rejects.toMatchObject({ code: "idempotency_key_required" });
      expect((await manager.confirm(auth, "workspace", body, deps)).body).toEqual({ bots: [{ id: "bot-1", private: "content" }] });
      const fresh = new ImportReviewManager({ registry: { ...registry, durableRunner: createDurableImportTransactionRunner(new InstallJournal(path, "workspace")) } });
      const replay = { status: 200, body: { bots: [], replayed: true, installedBotCount: 1 } };
      expect(await manager.confirm(auth, "workspace", body, deps)).toEqual(replay);
      expect(await fresh.confirm(auth, "workspace", body, deps)).toEqual(replay);
      await expect(fresh.confirm(auth, "workspace", { ...body, idempotencyKey: "wrong" }, deps)).rejects.toMatchObject({ code: "receipt_not_found" });
      await expect(fresh.confirm(auth, "other", body, deps)).rejects.toMatchObject({ code: "receipt_not_found" });
      await expect(fresh.confirm(auth, "workspace", body, deps, "org")).rejects.toMatchObject({ code: "receipt_not_found" });
      const journal = new InstallJournal(path, "workspace");
      journal.beginWithdrawal(PINNED_SHA);
      await expect(fresh.confirm(auth, "workspace", body, deps)).rejects.toMatchObject({ status: 503, code: "registry_withdrawal_unavailable" });
      await expect(fresh.confirm(auth, "workspace", { ...body, idempotencyKey: "wrong" }, deps)).rejects.toMatchObject({ code: "receipt_not_found" });
      journal.finishWithdrawal(PINNED_SHA);
      journal.denyCommitted(journal.snapshot()[0]!, { reason: "revoked", evidenceDigest: "b".repeat(64) });
      await expect(manager.confirm(auth, "workspace", body, deps)).rejects.toMatchObject({ code: "receipt_already_used" });
      await expect(fresh.confirm(auth, "workspace", body, deps)).rejects.toMatchObject({ code: "receipt_not_found" });
      expect(execute).toHaveBeenCalledTimes(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("validates catalog paths and adds the trusted repository URL", () => {
    const { catalog } = buildVerifiedFixtureRegistry();
    const parsed = parseTeamCatalog(catalog);
    expect(parsed.repositoryUrl).toBe(TEAM_LIBRARY_REPOSITORY);
    expect(parsed.teams[0]).toMatchObject({ slug: "engineering", members: 1 });

    const unsafe = structuredClone(catalog);
    unsafe.teams[0]!.manifest = "../private.json";
    expect(() => parseTeamCatalog(unsafe)).toThrow("safe catalog path");
  });

  it("loads catalog and selected entry only via commit-pinned verified seam and checks digest before parsing", async () => {
    const fetcher = makeRegistryFetcher();

    const catalog = await fetchTeamCatalog(fetcher);
    expect(catalog.teams.map((t) => t.slug)).toEqual(["engineering", "partner-desk"]);

    const loaded = await fetchLibraryTeam("engineering", fetcher);
    expect(loaded.format).toBe("komabot.package");
    expect(loaded.package.id).toBe("engineering");
    expect(loaded.package.publisher).toBeUndefined();

    // Never fetches mutable /main/ URLs.
    const calledUrls = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([u]) => String(u));
    expect(calledUrls.some((u) => u.includes("/main/"))).toBe(false);
    expect(calledUrls.every((u) => u.includes("/commits/HEAD") || u.includes(`/${PINNED_SHA}/`))).toBe(true);
  });

  it("returns the pinned verified package and canonical unsigned registry identity", async () => {
    const fixture = buildVerifiedFixtureRegistry();
    const fetcher = makeRegistryFetcher();
    const result = await fetchVerifiedRegistryPackage("engineering", PINNED_SHA.toUpperCase(), fetcher);
    expect(result.identity).toEqual({
      repository: TEAM_LIBRARY_REPOSITORY,
      commit: PINNED_SHA,
      slug: "engineering",
      release: "1.0.0",
      sha256: sha(fixture.engMd),
      assurance: "unsigned-registry-verified",
    });
    expect(result.document.package.id).toBe("engineering");
    expect(result.document.package.publisher).toBeUndefined();
    expect((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls.every(([url]) => String(url).includes(`/${PINNED_SHA}/`))).toBe(true);
    await expect(fetchVerifiedRegistryPackage("missing", PINNED_SHA, fetcher)).rejects.toMatchObject({ code: "registry_team_not_found" });
    await expect(fetchVerifiedRegistryPackage("engineering", "main", fetcher)).rejects.toThrow(/40-character/);
    await expect(fetchVerifiedRegistryPackage("engineering", PINNED_SHA, makeRegistryFetcher({ engMd: "tampered" }))).rejects.toThrow(/SHA-256 mismatch/);
  });

  it("rejects tampered bytes, revoked releases, missing ledger, tier mismatch, and author mismatch", async () => {
    await expect(fetchLibraryTeam("engineering", makeRegistryFetcher({ engMd: "---\ninvalid_yaml: [unclosed\n---\n" }))).rejects.toThrow(/SHA-256 mismatch/);

    const reg = buildVerifiedFixtureRegistry();
    await expect(
      fetchLibraryTeam(
        "engineering",
        makeRegistryFetcher({
          revoked: {
            format: "komabot.revoked",
            version: 1,
            revoked: [{ slug: "engineering", release: "1.0.0", reason: "compromised", date: "2026-12-01" }],
          },
        }),
      ),
    ).rejects.toThrow(/revoked/i);

    await expect(
      fetchLibraryTeam("engineering", makeRegistryFetcher({ releases: { format: "komabot.releases", version: 1, releases: [] } })),
    ).rejects.toThrow(/absent from registry\/releases\.json/);

    await expect(
      fetchLibraryTeam(
        "engineering",
        makeRegistryFetcher({ official: { format: "komabot.registry", version: 1, maintainers: ["laith-devlm"], official: [], featured: [] } }),
      ),
    ).rejects.toThrow(/tier mismatch/);

    const badAuthorCatalog = structuredClone(reg.catalog);
    badAuthorCatalog.teams[1]!.author = { name: "KomaBot Official", github: "acme-dev" };
    await expect(
      fetchLibraryTeam("partner-desk", makeRegistryFetcher({ catalog: badAuthorCatalog })),
    ).rejects.toThrow(/cannot claim KomaBot/);
  });

  it("normalizes public GitHub repository, blob, and raw links", () => {
    expect(githubManifestUrls("https://github.com/acme/team")).toEqual([
      "https://raw.githubusercontent.com/acme/team/main/komabot.md",
      "https://raw.githubusercontent.com/acme/team/main/team.md",
      "https://raw.githubusercontent.com/acme/team/main/team.komateam.json",
      "https://raw.githubusercontent.com/acme/team/main/team.komapackage.json",
      "https://raw.githubusercontent.com/acme/team/master/komabot.md",
      "https://raw.githubusercontent.com/acme/team/master/team.md",
      "https://raw.githubusercontent.com/acme/team/master/team.komateam.json",
      "https://raw.githubusercontent.com/acme/team/master/team.komapackage.json",
    ]);
    expect(githubManifestUrls("https://github.com/acme/team/blob/main/presets/seo.komateam.json")).toEqual([
      "https://raw.githubusercontent.com/acme/team/main/presets/seo.komateam.json",
    ]);
    expect(githubManifestUrls("https://raw.githubusercontent.com/acme/team/main/team.komateam.json")).toEqual([
      "https://raw.githubusercontent.com/acme/team/main/team.komateam.json",
    ]);
    expect(() => githubManifestUrls("http://example.com/team.json")).toThrow("public HTTPS GitHub");
    expect(() => githubManifestUrls("https://github.com/acme/team/blob/main/run.sh")).toThrow("Markdown playbook");
    expect(() => githubManifestUrls("https://github.com/acme/team?tab=readme")).toThrow("query parameters or fragments");
    expect(() => githubManifestUrls("https://github.com/acme/team/blob/main/%2e%2e/secret.json")).toThrow("not supported");
  });

  it("refuses the known community registry repository across supported GitHub URL forms before fetching", async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    const blockedUrls = [
      "https://github.com/laith-devlm/KomaBot-teams",
      "https://www.github.com/LAITH-DEVLM/komabot-teams",
      "https://github.com/laith-devlm/KomaBot-teams.git",
      "https://github.com/laith-devlm/komabot-teams/blob/main/teams/engineering/team.komateam.json",
      "https://github.com/laith-devlm/KomaBot-teams/raw/v1/packages/signal-desk.md",
      "https://raw.githubusercontent.com/laith-devlm/komabot-teams/main/catalog.json",
    ];
    for (const url of blockedUrls) {
      expect(() => githubManifestUrls(url)).toThrow(/disabled/i);
      await expect(fetchGithubTeam(url, fetcher)).rejects.toMatchObject({ status: 403, code: "community_registry_disabled" });
    }
    expect(fetcher).not.toHaveBeenCalled();

    // Unrelated repositories on the same or other owners remain unaffected
    expect(githubManifestUrls("https://github.com/laith-devlm/other-team")).toHaveLength(8);
  });

  it("resolves HEAD/branch refs to a pinned commit SHA and loads repository files", async () => {
    const commitSha = "a".repeat(40);
    const manifest = {
      format: "komabot.team",
      version: 2,
      team: {
        name: "Engineering",
        members: [{ key: "lead", name: "Ada", title: "Tech Lead", description: "Coordinates the work", appearance: { color: "purple" } }],
      },
    };
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === "https://api.github.com/repos/acme/team/commits/HEAD") {
        return new Response(commitSha, { status: 200 });
      }
      if (target === `https://raw.githubusercontent.com/acme/team/${commitSha}/team.komateam.json`) {
        return response(manifest);
      }
      return response({}, 404);
    }) as unknown as typeof fetch;

    const loaded = await fetchGithubTeam("https://github.com/acme/team", fetcher);
    if (loaded.format !== "komabot.team") throw new Error("expected a team manifest");
    expect(loaded.team.members[0]?.name).toBe("Ada");
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("loads a shared team file (package v2) from GitHub as a file, without its claimed publisher", async () => {
    const commitSha = "b".repeat(40);
    const shared = JSON.parse(readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8"));
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === "https://api.github.com/repos/acme/team/commits/main") {
        return new Response(commitSha, { status: 200 });
      }
      if (target === `https://raw.githubusercontent.com/acme/team/${commitSha}/sales-desk-1.3.0.komapackage.json`) {
        return response(shared);
      }
      return response({}, 404);
    }) as unknown as typeof fetch;
    const loaded = await fetchGithubTeam("https://github.com/acme/team/blob/main/sales-desk-1.3.0.komapackage.json", fetcher);
    if (loaded.format !== "komabot.package" || loaded.version !== 2) throw new Error("expected a shared team");
    expect(loaded.package.team?.name).toBe("Sales desk");
    expect(loaded.package.publisher).toBeUndefined();
  });
});

describe("the team library as a Chief of Staff reads it", () => {
  it("lists verified commit-pinned teams with summaries and roles, marks the team lead, and fails on unverified/unavailable files", async () => {
    const teams = await libraryTeamRoles(makeRegistryFetcher());
    expect(teams).toEqual([
      {
        name: "Engineering Team",
        summary: "Plan and ship software.",
        roles: [{ name: "Ada", title: "Tech Lead", does: "Coordinates the work", lead: true }],
      },
      {
        name: "Partner Desk",
        summary: "Partner outreach desk.",
        roles: [{ name: "Sam", title: "Partner Scout", does: "Researches partners.", lead: true }],
      },
    ]);
  });

  it("fails when the catalog or a selected entry fails verification", async () => {
    await expect(
      libraryTeamRoles(vi.fn(async (url: string | URL | Request) => {
        if (String(url).includes("/commits/")) return new Response(PINNED_SHA, { status: 200 });
        return response({}, 503);
      }) as unknown as typeof fetch),
    ).rejects.toThrow("HTTP 503");

    await expect(libraryTeamRoles(makeRegistryFetcher({ engMd: "tampered" }))).rejects.toThrow(/SHA-256 mismatch/);
  });
});
