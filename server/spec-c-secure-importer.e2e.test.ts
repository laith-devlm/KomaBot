import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { launchVerificationServer } from "../scripts/control-komabot.ts";
import { canonicalJson, parsePackageDocument } from "../shared/package-format.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const PUB_ID = "33333333-3333-4333-8333-333333333333";
const PKG_ID = "22222222-2222-4222-8222-222222222222";

function orgRelease(version: string) {
  const document: any = parsePackageDocument(JSON.parse(readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8")), { trust: "file" });
  document.package.release = version;
  document.package.publisher = { organization: "acme", name: "Acme Partners" };
  const bytes = canonicalJson(document);
  return { document, bytes, sha256: sha(bytes) };
}

function orgEntry(rel: ReturnType<typeof orgRelease>) {
  const pkg = rel.document.package;
  return {
    packageId: PKG_ID,
    ref: `acme/${pkg.id}`,
    name: pkg.name,
    tagline: pkg.tagline,
    kind: "team",
    publisher: { organizationId: PUB_ID, name: "Acme Partners", self: false },
    mode: "available",
    offAction: "keep",
    release: {
      version: pkg.release,
      sha256: rel.sha256,
      sizeBytes: Buffer.byteLength(rel.bytes),
      formatVersion: 2,
      publishedAt: 1_700_000_000_000,
      notes: "",
    },
    withdrawnReleases: [],
    contents: {
      bots: pkg.agents.length,
      skills: pkg.skills?.entries.length ?? 0,
      presets: pkg.presets?.length ?? 0,
      rooms: pkg.rooms?.length ?? 0,
      routines: pkg.routines?.length ?? 0,
      connections: pkg.connections?.length ?? 0,
      botNames: pkg.agents.map((a: any) => a.name),
    },
    scanFindings: 0,
  };
}

describe("SPEC C review/confirm E2E security and native format round trips", () => {
  it("enforces non-mutating prepare, receipt binding, anti-replay, org release lock, blocked registry, and native round trips", async () => {
    const orgKey = randomBytes(32).toString("hex");
    const fixture = await launchVerificationServer({ ...process.env, KOMABOT_TEST_ORG_LIBRARY_KEY: orgKey });
    const base = fixture.info.url;
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: (await response.json()) as any };
    };

    try {
      // Preserve pre-existing owner data across every import/refusal.
      const existing = await call("POST", "/api/bots", { name: "Existing Bot" });
      expect(existing.status).toBe(201);
      const beforeBots = (await call("GET", "/api/bots")).body.bots;
      const beforeRoutines = (await call("GET", "/api/routines")).body.routines;

      // 1. Approved pinned registry catalog is enabled (200 when reachable, 400 registry_fetch_failed when offline/private — never 403 disabled),
      // while unreviewed detail, direct github, and prepare(source=github) bypasses remain 403 community_registry_disabled.
      const catalog = await call("GET", "/api/team-library/catalog");
      expect(catalog.status).not.toBe(403);
      expect(catalog.body?.code).not.toBe("community_registry_disabled");
      expect(catalog.status === 200 || (catalog.status === 400 && catalog.body?.code === "registry_fetch_failed")).toBe(true);
      expect((await call("GET", "/api/team-library/teams/engineering")).status).toBe(403);
      expect(await call("POST", "/api/team-library/github", { url: "https://github.com/laith-devlm/KomaBot-teams" })).toMatchObject({
        status: 403,
        body: { code: "community_registry_disabled" },
      });
      expect(await call("POST", "/api/teams/import/prepare", {
        source: "github",
        url: "https://raw.githubusercontent.com/laith-devlm/komabot-teams/main/packages/chief-of-staff.md",
      })).toMatchObject({
        status: 403,
        body: { code: "community_registry_disabled" },
      });

      // 2. Old unpreviewed import paths refuse without receipt or with inline payload.
      const packageRaw = readFileSync(join(FIXTURES, "full-team.v2.json"), "utf8");
      expect(await call("POST", "/api/teams/import", JSON.parse(packageRaw))).toMatchObject({
        status: 400,
        body: { code: "confirm_payload_forbidden" },
      });
      expect(await call("POST", "/api/teams/import/confirm", {})).toMatchObject({
        status: 400,
        body: { code: "preview_required" },
      });
      expect((await call("POST", "/api/teams/import/prepare", null)).status).toBe(400);
      expect((await call("POST", "/api/teams/import/confirm", [])).status).toBe(400);
      expect(await call("POST", "/api/org-library/add", { packageId: PKG_ID })).toMatchObject({
        status: 400,
        body: { code: "confirm_payload_forbidden" },
      });

      // 3. Prepare returns inspectable preview & SHA-256 provenance while remaining non-mutating.
      const prep = await call("POST", "/api/teams/import/prepare", { source: "file", mode: "add", content: packageRaw });
      expect(prep.status).toBe(200);
      expect(prep.body).toMatchObject({
        receiptId: expect.any(String),
        planDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
        sourceKind: "file",
        format: "komabot.package",
        provenance: { trust: "file", assurance: "local", sha256: sha(packageRaw) },
        destination: { mode: "add", cwd: null, visibility: "workspace-default" },
        scopeDefaults: { protectedImport: "package", approvalDefault: "ask", routinesEnabledAfterInstall: false },
      });
      expect(prep.body.contents.bots.some((b: any) => typeof b.soul === "string" && b.soul.length > 0)).toBe(true);
      expect(prep.body.contents.skills.some((s: any) => s.instructions.includes("Pricing policy"))).toBe(true);
      expect(prep.body.contents.routines.some((r: any) => r.prompt && r.runOn === "koma" && r.enabledAfterInstall === false)).toBe(true);
      expect(prep.body.requiredEffects).toEqual([
        "create_bots:3", "install_skills:2", "offer_skills:1", "create_rooms:1",
        "create_paused_routines:2", "register_mcp_slots:1", "register_presets:1",
      ]);
      expect((await call("GET", "/api/bots")).body.bots).toEqual(beforeBots);
      expect((await call("GET", "/api/routines")).body.routines).toEqual(beforeRoutines);

      // 4. Confirm cannot replace content, alter destination via query string, or mismatch digest.
      expect(await call("POST", "/api/teams/import/confirm", { receiptId: prep.body.receiptId, content: packageRaw })).toMatchObject({
        status: 400,
        body: { code: "confirm_payload_forbidden" },
      });
      expect(await call("POST", "/api/teams/import/confirm?mode=project", { receiptId: prep.body.receiptId })).toMatchObject({
        status: 400,
        body: { code: "confirm_payload_forbidden" },
      });
      expect(await call("POST", "/api/teams/import/confirm", { receiptId: prep.body.receiptId, planDigest: "0".repeat(64) })).toMatchObject({
        status: 409,
        body: { code: "digest_mismatch" },
      });

      // 5. Confirm with idempotencyKey creates bots under SPEC A baseline; concurrent confirms never duplicate bots.
      const idemKey = "confirm-key-1";
      const [c1, c2] = await Promise.all([
        call("POST", "/api/teams/import/confirm", { receiptId: prep.body.receiptId, planDigest: prep.body.planDigest, idempotencyKey: idemKey }),
        call("POST", "/api/teams/import/confirm", { receiptId: prep.body.receiptId, planDigest: prep.body.planDigest, idempotencyKey: idemKey }),
      ]);
      expect([c1.status, c2.status]).toContain(201);
      expect([200, 201, 409]).toContain(c1.status);
      expect([200, 201, 409]).toContain(c2.status);
      expect((await call("GET", "/api/bots")).body.bots.filter((b: any) => b.section === "Sales desk")).toHaveLength(3);

      // Same idempotencyKey after completion returns the original outcome & bot IDs without duplicating.
      const retry = await call("POST", "/api/teams/import/confirm", {
        receiptId: prep.body.receiptId,
        planDigest: prep.body.planDigest,
        idempotencyKey: idemKey,
      });
      const winner = c1.status === 201 ? c1 : c2;
      expect(winner.body.offeredSkills).toEqual(prep.body.contents.offeredSkills);
      expect(retry.status).toBe(winner.status);
      expect(retry.body.bots.map((b: any) => b.id)).toEqual(winner.body.bots.map((b: any) => b.id));
      expect((await call("GET", "/api/bots")).body.bots.filter((b: any) => b.section === "Sales desk")).toHaveLength(3);

      // Replay without matching idempotencyKey refuses cleanly.
      expect(await call("POST", "/api/teams/import/confirm", { receiptId: prep.body.receiptId, planDigest: prep.body.planDigest })).toMatchObject({
        status: 409,
        body: { code: "receipt_already_used" },
      });

      // 6. Native komabot: 1 Markdown playbook & native komabot.backup round-trip cleanly.
      const mdRaw = readFileSync(join(FIXTURES, "legacy-botmrr.v1.md"), "utf8");
      const prepMd = await call("POST", "/api/teams/import/prepare", { source: "file", mode: "add", content: mdRaw });
      expect(prepMd.status).toBe(200);
      const confirmMd = await call("POST", "/api/teams/import/confirm", { receiptId: prepMd.body.receiptId, planDigest: prepMd.body.planDigest });
      expect(confirmMd.status).toBe(201);
      expect(confirmMd.body.bots[0].installedPackage).toMatchObject({ id: "signal-desk", source: "file", sha256: sha(mdRaw), assurance: "local" });

      const exportedBackup = await call("POST", "/api/teams/export", { format: "backup", name: "Native backup" });
      expect(exportedBackup.status, JSON.stringify(exportedBackup.body)).toBe(200);
      expect(exportedBackup.body.format).toBe("komabot.backup");
      expect(exportedBackup.body.routines.every((r: any) => r.runOn === "komabot" || r.runOn === "koma" || r.runOn === "cloud")).toBe(true);
      const prepBackup = await call("POST", "/api/teams/import/prepare", { source: "file", mode: "add", content: exportedBackup.body });
      expect(prepBackup.status).toBe(200);
      expect(prepBackup.body.sourceKind).toBe("backup");
      const confirmBackup = await call("POST", "/api/teams/import/confirm", { receiptId: prepBackup.body.receiptId, planDigest: prepBackup.body.planDigest });
      expect(confirmBackup.status).toBe(201);

      // 7. Org release identity lock: changing org release between preview and confirm refuses without silently upgrading.
      const blobs = join(fixture.info.dataDir, "org-library", "blobs");
      mkdirSync(blobs, { recursive: true });
      const relay = async (rel: ReturnType<typeof orgRelease>, version: number) => {
        writeFileSync(join(blobs, `${rel.sha256}.json`), rel.bytes, { mode: 0o600 });
        const catalog = JSON.stringify({
          format: "komabot.org-library",
          version: 1,
          libraryVersion: version,
          organization: { id: ORG_ID, name: "Customer Co" },
          packages: [orgEntry(rel)],
        });
        const r = await call("POST", "/api/testing/org-library", {
          library: { adminOrigin: "https://admin.example.com", organizationId: ORG_ID, organizationName: "Customer Co", digest: sha(catalog), catalog },
        }, { "x-komabot.test-org-library": orgKey });
        expect(r.status).toBe(200);
      };
      await relay(orgRelease("1.3.0"), 1);
      const prepOrg = await call("POST", "/api/teams/import/prepare", { source: "org", packageId: PKG_ID });
      expect(prepOrg.status).toBe(200);
      await relay(orgRelease("1.3.1"), 2);
      expect(await call("POST", "/api/org-library/add", { receiptId: prepOrg.body.receiptId, planDigest: prepOrg.body.planDigest })).toMatchObject({
        status: 409,
        body: { code: "release_changed" },
      });

      // Pre-existing owner bot remains intact throughout.
      expect((await call("GET", "/api/bots")).body.bots.some((b: any) => b.id === existing.body.bot.id && b.name === "Existing Bot")).toBe(true);
    } finally {
      await fixture.close();
    }
  }, 120_000);
});
