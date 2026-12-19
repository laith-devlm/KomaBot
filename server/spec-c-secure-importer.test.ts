import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  canonicalJson,
  parsePackageDocument,
} from "../shared/package-format.ts";
import { decodeStrictUtf8, strictJsonParse, strictYamlParse, StrictParseError } from "../shared/strict-parse.ts";
import { parseTeamBackup } from "../shared/team-backup.ts";
import { renderBotPackageMarkdown } from "./bot-package.ts";
import {
  createCurrentPersistenceTransactionRunner,
  ImportReviewManager,
} from "./import-review.ts";
import { fetchGithubTeamSnapshot } from "./team-library.ts";
import { parseTeamManifest } from "./team-manifest.ts";
import { sha256BytesHex, verifyRegistrySnapshot } from "./team-registry.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");

function sha(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

function makeSyntheticRegistryCorpus() {
  const pkgMd = readFileSync(join(FIXTURES, "legacy-botmrr.v1.md"), "utf8")
    .replace(/\r\n/g, "\n")
    .replace("  name: KomaBot\n", "  name: KomaBot\n  github: laith-devlm\n");
  const pkgParsed = parsePackageDocument(pkgMd, { trust: "file" });
  const skillMd = pkgParsed.package.skills!.entries[0]!.instructions;
  const teamManifest = JSON.stringify({
    format: "komabot.team",
    version: 1,
    team: {
      name: "Signal Desk",
      description: "A complete two-bot signal workflow.",
      members: pkgParsed.package.agents.map((a) => ({
        key: a.key,
        name: a.name,
        title: a.title ?? "",
        description: a.description ?? "",
        appearance: a.appearance,
      })),
      room: {
        name: "Signal Room",
        bulletin: "Separate direct evidence from inference.",
        defaultResponder: { kind: "member", member: "scout" },
      },
    },
  });
  const pkgSha = sha(pkgMd);
  const manSha = sha(teamManifest);
  const catalog = JSON.stringify({
    format: "komabot.catalog",
    version: 1,
    teams: [
      {
        slug: "signal-desk",
        version: "1.0.0",
        tier: "official",
        name: "Signal Desk",
        summary: "Find and explain the signal.",
        category: "Research",
        package: "packages/signal-desk.md",
        manifest: "teams/signal-desk/team.komateam.json",
        readme: "teams/signal-desk/README.md",
        members: 2,
        skills: ["teams/signal-desk/skills/source-check/SKILL.md"],
        requires: { apps: ["Reddit"] },
        author: pkgParsed.package.author,
        sha256: { package: pkgSha, manifest: manSha },
      },
    ],
  });
  const official = JSON.stringify({
    format: "komabot.registry",
    version: 1,
    maintainers: ["laith-devlm"],
    official: ["signal-desk"],
    featured: [],
  });
  const revoked = JSON.stringify({ format: "komabot.revoked", version: 1, revoked: [] });
  const releases = JSON.stringify({
    format: "komabot.releases",
    version: 1,
    releases: [{ slug: "signal-desk", release: "1.0.0", package: pkgSha, manifest: manSha }],
  });
  const files = new Map<string, Uint8Array>([
    ["packages/signal-desk.md", Buffer.from(pkgMd, "utf8")],
    ["teams/signal-desk/team.komateam.json", Buffer.from(teamManifest, "utf8")],
    ["teams/signal-desk/skills/source-check/SKILL.md", Buffer.from(skillMd, "utf8")],
  ]);
  return {
    catalogBytes: Buffer.from(catalog, "utf8"),
    officialBytes: Buffer.from(official, "utf8"),
    revokedBytes: Buffer.from(revoked, "utf8"),
    releasesBytes: Buffer.from(releases, "utf8"),
    files,
    pkgSha,
  };
}

describe("SPEC C native formats, strict parsing, registry verification, GitHub fetcher, and review seam", () => {
  it("refuses retired KomaBot/BotMRR/koma identifiers and enforces native formats", () => {
    const valid = JSON.parse(readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8"));
    expect(() => parsePackageDocument({ ...valid, format: "legacy.package" })).toThrow();
    const withLegacyRunOn = structuredClone(valid);
    withLegacyRunOn.package.routines[0].runOn = "legacy";
    expect(() => parsePackageDocument(withLegacyRunOn)).toThrow();
    expect(() => parseTeamManifest({
      format: "legacy.team",
      version: 2,
      team: { name: "Legacy", members: [{ key: "a", name: "Ada", appearance: { color: "blue" } }] },
    })).toThrow();
    expect(() => parseTeamBackup({
      format: "legacy.backup",
      version: 1,
      name: "B",
      exportedAt: 1,
      bots: [],
      groups: [],
      routines: [],
    })).toThrow();

    const md = readFileSync(join(FIXTURES, "legacy-botmrr.v1.md"), "utf8");
    expect(() => parsePackageDocument(md.replace("komabot: 1", "botmrr: 1"))).toThrow();
    const { approval: _a, connections: _c, seed: _s, playbooks: _p, skills: _sk, appearance: { avatar: _av, ...look }, ...leadRest } = valid.package.agents[0];
    const rendered = renderBotPackageMarkdown({
      format: "komabot.package",
      version: 1,
      package: { ...parsePackageDocument(md).package, agents: [{ ...leadRest, appearance: look }], playbooks: undefined, skills: undefined, rooms: undefined, routines: undefined },
    });
    expect(rendered).toContain("komabot: 1");
    expect(rendered).not.toContain("botmrr:");
    expect(parsePackageDocument(rendered).format).toBe("komabot.package");
  });

  it("enforces strict UTF-8, duplicate key, YAML alias, __proto__, and depth limits", () => {
    expect(() => decodeStrictUtf8(new Uint8Array([0xff, 0xfe, 0x80]))).toThrow(StrictParseError);
    expect(() => strictJsonParse('{"a":1,"a":2}')).toThrow(/Duplicate JSON key/);
    expect(() => strictJsonParse('{"a":1,"\\u0061":2}')).toThrow(/Duplicate JSON key/);
    expect(() => strictJsonParse('{"__proto__":1}')).toThrow(/Forbidden JSON key/);
    expect(() => strictJsonParse("[".repeat(40) + "0" + "]".repeat(40))).toThrow(/maximum depth/);
    expect(() => strictYamlParse("a: &x\n  b: 1\nc: *x\n")).toThrow();
    expect(() => strictYamlParse("a: 1\na: 2\n")).toThrow();
    expect(() => strictYamlParse("x: " + "[".repeat(40) + "1" + "]".repeat(40))).toThrow(/maximum depth/);

    const md = readFileSync(join(FIXTURES, "legacy-botmrr.v1.md"), "utf8");
    const aliasBombed = md.replace("category: Research", "category: &cat Research\ntags:\n  - *cat");
    expect(() => parsePackageDocument(aliasBombed)).toThrow();
  });

  it("verifies pinned synthetic registry corpus and rejects hash, ledger, revocation, tier, skill, and cap violations", () => {
    const corpus = makeSyntheticRegistryCorpus();
    const run = (overrides: Partial<ReturnType<typeof makeSyntheticRegistryCorpus>> = {}) =>
      verifyRegistrySnapshot({
        repositoryUrl: "https://github.com/example/synthetic-registry",
        catalogBytes: overrides.catalogBytes ?? corpus.catalogBytes,
        officialBytes: overrides.officialBytes ?? corpus.officialBytes,
        revokedBytes: overrides.revokedBytes ?? corpus.revokedBytes,
        releasesBytes: overrides.releasesBytes ?? corpus.releasesBytes,
        readFile: (p) => (overrides.files ?? corpus.files).get(p) ?? null,
      });

    expect(run()).toEqual({
      templates: 1,
      bots: 2,
      skillRefs: 1,
      uniqueSkills: 1,
      verifiedDigests: 2,
      revokedEntries: 0,
      aggregateBytes: expect.any(Number),
    });

    const tamperedFiles = new Map(corpus.files);
    tamperedFiles.set("packages/signal-desk.md", Buffer.from("tampered", "utf8"));
    expect(() => run({ files: tamperedFiles })).toThrow(/SHA-256 mismatch/);

    const revoked = Buffer.from(JSON.stringify({
      format: "komabot.revoked",
      version: 1,
      revoked: [{ slug: "signal-desk", release: "1.0.0", sha256: corpus.pkgSha, reason: "compromised", date: "2026-12-01" }],
    }), "utf8");
    expect(() => run({ revokedBytes: revoked })).toThrow(/revoked/i);

    const missingLedger = Buffer.from(JSON.stringify({ format: "komabot.releases", version: 1, releases: [] }), "utf8");
    expect(() => run({ releasesBytes: missingLedger })).toThrow(/absent from registry\/releases\.json/);

    const wrongTier = Buffer.from(JSON.stringify({
      format: "komabot.registry",
      version: 1,
      maintainers: ["laith-devlm"],
      official: [],
      featured: [],
    }), "utf8");
    expect(() => run({ officialBytes: wrongTier })).toThrow(/tier mismatch/);

    const missingSkillFiles = new Map(corpus.files);
    missingSkillFiles.delete("teams/signal-desk/skills/source-check/SKILL.md");
    expect(() => run({ files: missingSkillFiles })).toThrow(/Missing skill file/);
  });

  it.skipIf(!process.env.KOMABOT_TEAMS_SNAPSHOT_REPO)("verifies the pinned KomaBot-teams Git snapshot", () => {
    const dir = process.env.KOMABOT_TEAMS_SNAPSHOT_REPO!;
    const commit = "70f52bf7a46e049e5dc4cf7ea3d4b08ecf384362";
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { maxBuffer: 16 * 1024 * 1024 });
    let paths: Set<string>;
    try {
      const origin = git("remote", "get-url", "origin").toString("utf8").trim();
      if (!/^https:\/\/github\.com\/laith-devlm\/KomaBot-teams(?:\.git)?\/?$/i.test(origin)) {
        throw new Error("unexpected origin");
      }
      if (git("rev-parse", "--verify", `${commit}^{commit}`).toString("utf8").trim() !== commit) {
        throw new Error("unexpected commit");
      }
      paths = new Set(git("ls-tree", "-r", "--name-only", "-z", commit).toString("utf8").split("\0").filter(Boolean));
    } catch (error) {
      throw new Error(`Requested KomaBot-teams snapshot ${commit} unavailable or repository guard failed`, { cause: error });
    }
    const readObject = (rel: string): Buffer | null => paths.has(rel) ? git("show", `${commit}:${rel}`) : null;
    const required = (rel: string): Buffer => {
      const bytes = readObject(rel);
      if (!bytes) throw new Error(`Pinned snapshot missing ${rel}`);
      return bytes;
    };
    const summary = verifyRegistrySnapshot({
      repositoryUrl: "https://github.com/laith-devlm/KomaBot-teams",
      catalogBytes: required("catalog.json"),
      officialBytes: required("registry/official.json"),
      revokedBytes: required("registry/revoked.json"),
      releasesBytes: required("registry/releases.json"),
      readFile: readObject,
    });
    expect(summary).toMatchObject({
      templates: 11,
      bots: 19,
      skillRefs: 33,
      uniqueSkills: 33,
      verifiedDigests: 22,
    });
  });

  it("hardens GitHub fetch against redirects, streaming overflow, invalid UTF-8, duplicate keys, and preserves unverified provenance", async () => {
    const commitSha = "c".repeat(40);
    const validDoc = JSON.parse(readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8"));
    const canonicalBytes = Buffer.from(JSON.stringify(validDoc), "utf8");
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      const target = String(url);
      if (target === "https://api.github.com/repos/acme/team/commits/main") {
        return new Response(commitSha, { status: 200 });
      }
      if (target === `https://raw.githubusercontent.com/acme/team/${commitSha}/team.komapackage.json`) {
        return new Response(canonicalBytes, { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;

    const snapshot = await fetchGithubTeamSnapshot("https://github.com/acme/team/blob/main/team.komapackage.json", fetcher);
    expect(snapshot.rawSha256).toBe(sha256BytesHex(canonicalBytes));
    expect(snapshot.github).toEqual({ owner: "acme", repo: "team", ref: "main", commit: commitSha, path: "team.komapackage.json" });
    if (snapshot.team.format !== "komabot.package" || snapshot.team.version !== 2) throw new Error("expected v2");
    expect(snapshot.team.package.publisher).toBeUndefined();

    // Oversized streamed body aborts before reading entire stream.
    let pulled = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(600_000));
      },
    });
    const hugeFetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/commits/")) return new Response(commitSha, { status: 200 });
      return new Response(hugeStream, { status: 200 });
    }) as unknown as typeof fetch;
    await expect(fetchGithubTeamSnapshot("https://github.com/acme/team/blob/main/big.md", hugeFetcher)).rejects.toThrow(/too large/i);
    expect(pulled).toBeLessThan(4);

    // Duplicate JSON keys rejected from remote body.
    const dupFetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/commits/")) return new Response(commitSha, { status: 200 });
      return new Response('{"format":"komabot.package","format":"komabot.package"}', { status: 200 });
    }) as unknown as typeof fetch;
    await expect(fetchGithubTeamSnapshot("https://github.com/acme/team/blob/main/dup.komapackage.json", dupFetcher)).rejects.toThrow(/Duplicate JSON key/);
  });

  it("enforces receipt expiry, principal/workspace binding, and transaction seam on ImportReviewManager", async () => {
    let clock = 1_000_000;
    const runs: string[] = [];
    const runner = {
      ...createCurrentPersistenceTransactionRunner(),
      run<T extends { status: number; body: Record<string, unknown> }>(req: { planDigest: string; execute: () => T }): T {
        runs.push(req.planDigest);
        return req.execute();
      },
    };
    const mgr = new ImportReviewManager({ transactionRunner: runner, now: () => clock });
    const doc = parsePackageDocument(JSON.parse(readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8")));
    const authA = { kind: "session", via: "cookie", scopes: ["admin", "client"], session: { id: "s-a", email: "alice@example.com" } } as any;
    const authB = { kind: "session", via: "cookie", scopes: ["admin", "client"], session: { id: "s-b", email: "bob@example.com" } } as any;
    const preview = await mgr.prepare(authA, "ws-1", { source: "file", content: canonicalJson(doc) }, null);

    expect(preview.contents.bots.some((b) => b.soul)).toBe(true);
    expect(preview.contents.skills.some((s) => s.instructions.includes("Pricing policy"))).toBe(true);
    expect(preview.contents.routines.some((r) => r.prompt.includes("Summarize"))).toBe(true);
    expect(preview.withheldEffects).toContainEqual({ item: "agents[lead].approval", reason: "forced_to_ask_baseline" });

    const confirmDeps = {
      store: {} as any,
      routines: null,
      orgLibrary: null,
      broadcast: () => {},
      publicBot: (b: any) => b,
      publicGroupState: (g: any) => g,
      groupWithThread: (g: any) => g,
      defaultSelection: async () => ({ instanceId: "i", model: "m" }),
      packageImportDeps: () => ({} as any),
    };

    // Wrong principal refused.
    await expect(mgr.confirm(authB, "ws-1", { receiptId: preview.receiptId, planDigest: preview.planDigest }, confirmDeps)).rejects.toMatchObject({
      status: 403,
      code: "receipt_principal_mismatch",
    });
    // Wrong workspace refused.
    await expect(mgr.confirm(authA, "ws-2", { receiptId: preview.receiptId, planDigest: preview.planDigest }, confirmDeps)).rejects.toMatchObject({
      status: 409,
      code: "receipt_workspace_mismatch",
    });
    // Expired receipt refused.
    clock += 16 * 60_000;
    await expect(mgr.confirm(authA, "ws-1", { receiptId: preview.receiptId, planDigest: preview.planDigest }, confirmDeps)).rejects.toMatchObject({
      status: 409,
      code: "receipt_expired",
    });
    expect(runs).toEqual([]);

    // Concurrent confirm while in-flight rejects overlapping caller and digest duplicate without running twice.
    let releaseSelection!: (value: { instanceId: string; model: string }) => void;
    const pendingSelection = new Promise<{ instanceId: string; model: string }>((resolve) => {
      releaseSelection = resolve;
    });
    const slowMgr = new ImportReviewManager();
    const p1 = await slowMgr.prepare(authA, "ws-1", { source: "file", content: canonicalJson(doc) }, null);
    const p2 = await slowMgr.prepare(authA, "ws-1", { source: "file", content: canonicalJson(doc) }, null);
    const inFlightConfirm = slowMgr.confirm(authA, "ws-1", { receiptId: p1.receiptId, planDigest: p1.planDigest, idempotencyKey: "k-1" }, {
      ...confirmDeps,
      defaultSelection: () => pendingSelection,
      packageImportDeps: () => ({
        store: {
          bots: [],
          groups: [],
          sections: [],
          createBot: () => { throw new Error("stop-before-mutate"); },
        } as any,
        routines: { createImported: () => ({} as any), remove: () => true },
        skills: { install: () => ({ error: "n/a" }), setEnabled: () => ({ error: "n/a" }) },
        memory: { writeIndex: () => {}, writeTopic: () => {} },
        mcp: { servers: () => ({}), refusal: () => undefined, persist: () => {} },
        sections: { writeBrief: () => {} },
        images: { save: () => "" },
        defaultSelection: () => ({ instanceId: "i", model: "m" }),
      }),
    });
    await expect(slowMgr.confirm(authA, "ws-1", { receiptId: p1.receiptId, planDigest: p1.planDigest, idempotencyKey: "k-1" }, confirmDeps)).rejects.toMatchObject({
      status: 409,
      code: "import_in_progress",
    });
    await expect(slowMgr.confirm(authA, "ws-1", { receiptId: p2.receiptId, planDigest: p2.planDigest, idempotencyKey: "k-2" }, confirmDeps)).rejects.toMatchObject({
      status: 409,
      code: "import_in_progress",
    });
    releaseSelection({ instanceId: "i", model: "m" });
    await expect(inFlightConfirm).rejects.toThrow("stop-before-mutate");
  });
});
