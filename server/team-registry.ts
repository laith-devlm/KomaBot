import { createHash } from "node:crypto";

import {
  PACKAGE_V1_VERSION,
  parsePackageDocument,
  type PackageDocument,
} from "../shared/package-format.ts";
import { parseSkillMd } from "../shared/skill-md.ts";
import { decodeStrictUtf8, strictJsonParse } from "../shared/strict-parse.ts";
import { parseTeamManifest, type ParsedTeamManifest, type TeamManifestInput } from "./team-manifest.ts";

export const TEAM_CATALOG_FORMAT = "komabot.catalog" as const;
export const TEAM_REGISTRY_FORMAT = "komabot.registry" as const;
export const TEAM_REVOKED_FORMAT = "komabot.revoked" as const;
export const TEAM_RELEASES_FORMAT = "komabot.releases" as const;

export const REGISTRY_LIMITS = {
  catalogBytes: 256_000,
  registryFileBytes: 512_000,
  packageBytes: 1_000_000,
  manifestBytes: 1_000_000,
  skillBytes: 256_000,
  avatarBytes: 64 * 1024,
  maxTeams: 100,
  maxBotsPerTeam: 200,
  maxSkillsPerTeam: 20,
  maxTotalBots: 2_000,
  maxTotalSkills: 1_000,
  maxAggregateBytes: 16 * 1024 * 1024,
} as const;

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const HEX64 = /^[0-9a-f]{64}$/;
const GITHUB_HANDLE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const DATE_YMD = /^\d{4}-\d{2}-\d{2}$/;

export interface TeamCatalogAvatar {
  key: string;
  name: string;
  color: string;
  mascotBody?: string;
  mascotExpression?: string;
  picture?: string;
  pictureSha256?: string;
}

export interface TeamCatalogEntry {
  slug: string;
  version?: string;
  tier?: "official" | "community";
  name: string;
  summary: string;
  category: string;
  outcome?: string;
  setupMinutes?: number;
  featured?: boolean;
  package?: string;
  manifest: string;
  readme: string;
  members: number;
  skills: string[];
  requires: { apps: string[] };
  author?: { name: string; github?: string; url?: string };
  sha256?: { package: string; manifest: string };
  avatars?: TeamCatalogAvatar[];
}

export interface TeamCatalog {
  format: typeof TEAM_CATALOG_FORMAT;
  version: 1;
  repositoryUrl: string;
  teams: TeamCatalogEntry[];
}

export interface OfficialRegistry {
  format: typeof TEAM_REGISTRY_FORMAT;
  version: 1;
  maintainers: string[];
  official: string[];
  featured: string[];
}

export interface RevokedEntry {
  slug: string;
  release?: string;
  sha256?: string;
  reason: string;
  date: string;
}

export interface RevokedRegistry {
  format: typeof TEAM_REVOKED_FORMAT;
  version: 1;
  revoked: RevokedEntry[];
}

export interface ReleaseLedgerEntry {
  slug: string;
  release: string;
  package: string;
  manifest: string;
}

export interface ReleasesRegistry {
  format: typeof TEAM_RELEASES_FORMAT;
  version: 1;
  releases: ReleaseLedgerEntry[];
}

export interface RegistrySnapshotVerification {
  templates: number;
  bots: number;
  skillRefs: number;
  uniqueSkills: number;
  verifiedDigests: number;
  revokedEntries: number;
  aggregateBytes: number;
}

export interface VerifiedRegistryMetadata {
  catalog: TeamCatalog;
  official: OfficialRegistry;
  revoked: RevokedRegistry;
  ledger: ReleasesRegistry;
  officialSet: Set<string>;
  featuredSet: Set<string>;
  maintainerSet: Set<string>;
  ledgerByKey: Map<string, ReleaseLedgerEntry>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function reqText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} is required`);
  const normalized = value.trim();
  if (normalized.length > max) throw new Error(`${field} is too long`);
  return normalized;
}

function relativeFile(value: unknown, field: string, suffix: string, prefix: string): string {
  const path = reqText(value, field, 300);
  if (
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((part) => !part || part === "." || part === "..") ||
    !path.startsWith(prefix) ||
    !path.endsWith(suffix)
  ) {
    throw new Error(`${field} is not a safe catalog path`);
  }
  return path;
}

function stringList(value: unknown, field: string, maxItems: number): string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw new Error(`${field} is invalid`);
  return value.map((item, index) => reqText(item, `${field}[${index}]`, 100));
}

function semverText(value: unknown, field: string): string {
  const v = reqText(value, field, 40);
  if (!SEMVER.test(v) || v === "0.0.0") throw new Error(`${field} must be a valid semver`);
  return v;
}

function shaText(value: unknown, field: string): string {
  const s = reqText(value, field, 64);
  if (!HEX64.test(s)) throw new Error(`${field} must be a 64-character hex sha256`);
  return s;
}

export function sha256BytesHex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Validate a pinned native catalog document before use. */
export function parseTeamCatalog(value: unknown, repositoryUrl: string): TeamCatalog {
  if (!isRecord(value) || value.format !== TEAM_CATALOG_FORMAT || value.version !== 1) {
    throw new Error("The team library catalog is not supported");
  }
  if (!Array.isArray(value.teams) || value.teams.length > REGISTRY_LIMITS.maxTeams) {
    throw new Error("The team library catalog is invalid");
  }
  const slugs = new Set<string>();
  let totalBots = 0;
  let totalSkills = 0;
  const teams = value.teams.map((raw, index): TeamCatalogEntry => {
    const field = `teams[${index}]`;
    if (!isRecord(raw)) throw new Error(`${field} is invalid`);
    const slug = reqText(raw.slug, `${field}.slug`, 80);
    if (!SLUG.test(slug) || slugs.has(slug)) throw new Error(`${field}.slug is invalid`);
    slugs.add(slug);
    const prefix = `teams/${slug}/`;
    const requires = isRecord(raw.requires) ? raw.requires : {};
    const members =
      typeof raw.members === "number" &&
      Number.isSafeInteger(raw.members) &&
      raw.members > 0 &&
      raw.members <= REGISTRY_LIMITS.maxBotsPerTeam
        ? raw.members
        : (() => { throw new Error(`${field}.members is invalid`); })();
    totalBots += members;
    if (totalBots > REGISTRY_LIMITS.maxTotalBots) {
      throw new Error("The team library catalog exceeds total bot limit");
    }
    if (!Array.isArray(raw.skills) || raw.skills.length > REGISTRY_LIMITS.maxSkillsPerTeam) {
      throw new Error(`${field}.skills is invalid`);
    }
    const skills = raw.skills.map((skill, skillIndex) =>
      relativeFile(skill, `${field}.skills[${skillIndex}]`, "SKILL.md", `${prefix}skills/`),
    );
    totalSkills += skills.length;
    if (totalSkills > REGISTRY_LIMITS.maxTotalSkills) {
      throw new Error("The team library catalog exceeds total skill limit");
    }

    let author: TeamCatalogEntry["author"];
    if (raw.author !== undefined) {
      if (!isRecord(raw.author)) throw new Error(`${field}.author is invalid`);
      const github = raw.author.github !== undefined ? reqText(raw.author.github, `${field}.author.github`, 39) : undefined;
      if (github !== undefined && !GITHUB_HANDLE.test(github)) throw new Error(`${field}.author.github is invalid`);
      author = {
        name: reqText(raw.author.name, `${field}.author.name`, 100),
        ...(github ? { github } : {}),
        ...(raw.author.url !== undefined ? { url: reqText(raw.author.url, `${field}.author.url`, 500) } : {}),
      };
    }

    let sha256: TeamCatalogEntry["sha256"];
    if (raw.sha256 !== undefined) {
      if (!isRecord(raw.sha256)) throw new Error(`${field}.sha256 is invalid`);
      sha256 = {
        package: shaText(raw.sha256.package, `${field}.sha256.package`),
        manifest: shaText(raw.sha256.manifest, `${field}.sha256.manifest`),
      };
    }

    let avatars: TeamCatalogAvatar[] | undefined;
    if (raw.avatars !== undefined) {
      if (!Array.isArray(raw.avatars) || raw.avatars.length > REGISTRY_LIMITS.maxBotsPerTeam) {
        throw new Error(`${field}.avatars is invalid`);
      }
      avatars = raw.avatars.map((av, avIdx) => {
        if (!isRecord(av)) throw new Error(`${field}.avatars[${avIdx}] is invalid`);
        return {
          key: reqText(av.key, `${field}.avatars[${avIdx}].key`, 64),
          name: reqText(av.name, `${field}.avatars[${avIdx}].name`, 100),
          color: reqText(av.color, `${field}.avatars[${avIdx}].color`, 30),
          ...(av.mascotBody !== undefined ? { mascotBody: reqText(av.mascotBody, `${field}.avatars[${avIdx}].mascotBody`, 40) } : {}),
          ...(av.mascotExpression !== undefined ? { mascotExpression: reqText(av.mascotExpression, `${field}.avatars[${avIdx}].mascotExpression`, 80) } : {}),
          ...(av.picture !== undefined ? { picture: relativeFile(av.picture, `${field}.avatars[${avIdx}].picture`, "", `${prefix}avatars/`) } : {}),
          ...(av.pictureSha256 !== undefined ? { pictureSha256: shaText(av.pictureSha256, `${field}.avatars[${avIdx}].pictureSha256`) } : {}),
        };
      });
    }

    const tier = raw.tier === undefined
      ? undefined
      : raw.tier === "official" || raw.tier === "community"
        ? raw.tier
        : (() => { throw new Error(`${field}.tier is invalid`); })();

    return {
      slug,
      ...(raw.version !== undefined ? { version: semverText(raw.version, `${field}.version`) } : {}),
      ...(tier ? { tier } : {}),
      name: reqText(raw.name, `${field}.name`, 100),
      summary: reqText(raw.summary, `${field}.summary`, 300),
      category: reqText(raw.category, `${field}.category`, 80),
      ...(typeof raw.outcome === "string" ? { outcome: reqText(raw.outcome, `${field}.outcome`, 300) } : {}),
      ...(typeof raw.setupMinutes === "number" && Number.isSafeInteger(raw.setupMinutes) && raw.setupMinutes > 0 && raw.setupMinutes <= 240
        ? { setupMinutes: raw.setupMinutes }
        : {}),
      ...(typeof raw.featured === "boolean" ? { featured: raw.featured } : {}),
      ...(raw.package !== undefined
        ? { package: relativeFile(raw.package, `${field}.package`, ".md", "packages/") }
        : {}),
      manifest: relativeFile(raw.manifest, `${field}.manifest`, ".komateam.json", prefix),
      readme: relativeFile(raw.readme, `${field}.readme`, "README.md", prefix),
      members,
      skills,
      requires: { apps: stringList(requires.apps ?? [], `${field}.requires.apps`, 30) },
      ...(author ? { author } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(avatars ? { avatars } : {}),
    };
  });

  return {
    format: TEAM_CATALOG_FORMAT,
    version: 1,
    repositoryUrl,
    teams,
  };
}

export function parseOfficialRegistry(value: unknown): OfficialRegistry {
  if (!isRecord(value) || value.format !== TEAM_REGISTRY_FORMAT || value.version !== 1) {
    throw new Error("Invalid registry/official.json header");
  }
  const slugList = (raw: unknown, field: string): string[] => {
    if (!Array.isArray(raw)) throw new Error(`${field} must be an array`);
    const out = raw.map((item, idx) => {
      const s = reqText(item, `${field}[${idx}]`, 80);
      if (!SLUG.test(s)) throw new Error(`${field}[${idx}] must be a valid slug`);
      return s;
    });
    if (new Set(out).size !== out.length) throw new Error(`${field} contains duplicate slugs`);
    return out;
  };
  if (!Array.isArray(value.maintainers)) throw new Error("maintainers must be an array");
  const maintainers = value.maintainers.map((m, idx) => {
    const handle = reqText(m, `maintainers[${idx}]`, 39);
    if (!GITHUB_HANDLE.test(handle)) throw new Error(`maintainers[${idx}] must be a GitHub handle`);
    return handle.toLowerCase();
  });
  return {
    format: TEAM_REGISTRY_FORMAT,
    version: 1,
    maintainers,
    official: slugList(value.official, "official"),
    featured: slugList(value.featured ?? [], "featured"),
  };
}

export function parseRevokedRegistry(value: unknown): RevokedRegistry {
  if (!isRecord(value) || value.format !== TEAM_REVOKED_FORMAT || value.version !== 1 || !Array.isArray(value.revoked)) {
    throw new Error("Invalid registry/revoked.json");
  }
  const revoked: RevokedEntry[] = value.revoked.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`revoked[${idx}] must be an object`);
    const slug = reqText(item.slug, `revoked[${idx}].slug`, 80);
    if (!SLUG.test(slug)) throw new Error(`revoked[${idx}].slug must be a valid slug`);
    const date = reqText(item.date, `revoked[${idx}].date`, 20);
    if (!DATE_YMD.test(date)) throw new Error(`revoked[${idx}].date must use YYYY-MM-DD`);
    return {
      slug,
      ...(item.release !== undefined ? { release: semverText(item.release, `revoked[${idx}].release`) } : {}),
      ...(item.sha256 !== undefined ? { sha256: shaText(item.sha256, `revoked[${idx}].sha256`) } : {}),
      reason: reqText(item.reason, `revoked[${idx}].reason`, 500),
      date,
    };
  });
  return { format: TEAM_REVOKED_FORMAT, version: 1, revoked };
}

export function parseReleasesRegistry(value: unknown): ReleasesRegistry {
  if (!isRecord(value) || value.format !== TEAM_RELEASES_FORMAT || value.version !== 1 || !Array.isArray(value.releases)) {
    throw new Error("Invalid registry/releases.json");
  }
  const seen = new Set<string>();
  const releases: ReleaseLedgerEntry[] = value.releases.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`releases[${idx}] must be an object`);
    const slug = reqText(item.slug, `releases[${idx}].slug`, 80);
    if (!SLUG.test(slug)) throw new Error(`releases[${idx}].slug is invalid`);
    const release = semverText(item.release, `releases[${idx}].release`);
    const id = `${slug}@${release}`;
    if (seen.has(id)) throw new Error(`Duplicate release ledger entry: ${id}`);
    seen.add(id);
    return {
      slug,
      release,
      package: shaText(item.package, `releases[${idx}].package`),
      manifest: shaText(item.manifest, `releases[${idx}].manifest`),
    };
  });
  return { format: TEAM_RELEASES_FORMAT, version: 1, releases };
}

export function isRevokedEntry(entry: Pick<TeamCatalogEntry, "slug" | "version"> & { sha256?: { package?: string } }, revoked: RevokedRegistry): RevokedEntry | undefined {
  return revoked.revoked.find((rule) => {
    if (rule.slug !== entry.slug) return false;
    if (rule.sha256 && rule.sha256 !== entry.sha256?.package) return false;
    if (rule.release && rule.release !== entry.version) return false;
    return true;
  });
}

export function verifyRegistryMetadata(input: {
  repositoryUrl: string;
  catalogBytes: Uint8Array;
  officialBytes: Uint8Array;
  revokedBytes: Uint8Array;
  releasesBytes: Uint8Array;
}): { meta: VerifiedRegistryMetadata; metadataBytes: number } {
  if (input.catalogBytes.byteLength > REGISTRY_LIMITS.catalogBytes) {
    throw new Error(`catalog.json exceeds size limit (${REGISTRY_LIMITS.catalogBytes})`);
  }
  for (const [label, bytes] of [
    ["registry/official.json", input.officialBytes],
    ["registry/revoked.json", input.revokedBytes],
    ["registry/releases.json", input.releasesBytes],
  ] as const) {
    if (bytes.byteLength > REGISTRY_LIMITS.registryFileBytes) {
      throw new Error(`${label} exceeds size limit (${REGISTRY_LIMITS.registryFileBytes})`);
    }
  }
  const metadataBytes =
    input.catalogBytes.byteLength +
    input.officialBytes.byteLength +
    input.revokedBytes.byteLength +
    input.releasesBytes.byteLength;
  if (metadataBytes > REGISTRY_LIMITS.maxAggregateBytes) {
    throw new Error(`Registry snapshot exceeds aggregate byte cap (${REGISTRY_LIMITS.maxAggregateBytes})`);
  }

  const catalog = parseTeamCatalog(strictJsonParse(decodeStrictUtf8(input.catalogBytes)), input.repositoryUrl);
  const official = parseOfficialRegistry(strictJsonParse(decodeStrictUtf8(input.officialBytes)));
  const revoked = parseRevokedRegistry(strictJsonParse(decodeStrictUtf8(input.revokedBytes)));
  const ledger = parseReleasesRegistry(strictJsonParse(decodeStrictUtf8(input.releasesBytes)));

  return {
    meta: {
      catalog,
      official,
      revoked,
      ledger,
      officialSet: new Set(official.official),
      featuredSet: new Set(official.featured),
      maintainerSet: new Set(official.maintainers.map((m) => m.toLowerCase())),
      ledgerByKey: new Map(ledger.releases.map((r) => [`${r.slug}@${r.release}`, r])),
    },
    metadataBytes,
  };
}

export function verifyCatalogEntryMetadata(entry: TeamCatalogEntry, meta: VerifiedRegistryMetadata): ReleaseLedgerEntry {
  const release = verifyCatalogEntryTrust(entry, meta);
  const revokedRule = isRevokedEntry(entry, meta.revoked);
  if (revokedRule) throw new Error(`${entry.slug}@${entry.version} is revoked: ${revokedRule.reason}`);
  return release;
}

export function verifyCatalogEntryTrust(entry: TeamCatalogEntry, meta: VerifiedRegistryMetadata): ReleaseLedgerEntry {
  if (!entry.version) throw new Error(`${entry.slug} is missing version`);
  if (!entry.package) throw new Error(`${entry.slug} is missing package path`);
  if (!entry.sha256) throw new Error(`${entry.slug} is missing sha256 digests`);
  const expectedTier = meta.officialSet.has(entry.slug) ? "official" : "community";
  if (entry.tier && entry.tier !== expectedTier) {
    throw new Error(`${entry.slug} tier mismatch: expected ${expectedTier}, got ${entry.tier}`);
  }
  if (Boolean(entry.featured) !== meta.featuredSet.has(entry.slug)) {
    throw new Error(`${entry.slug} featured flag does not match registry/official.json`);
  }

  if (!entry.author) {
    throw new Error(`${entry.slug} is missing author metadata`);
  }
  if (expectedTier === "official") {
    if (meta.maintainerSet.size > 0 && (!entry.author.github || !meta.maintainerSet.has(entry.author.github.toLowerCase()))) {
      throw new Error(`${entry.slug} official author github is not listed in registry/official.json maintainers`);
    }
  } else {
    if (!entry.author.github) {
      throw new Error(`${entry.slug} community entry requires author.github`);
    }
    if (/\bkomabot\b/i.test(entry.author.name)) {
      throw new Error(`${entry.slug} community entry cannot claim KomaBot author name`);
    }
  }

  const ledgerEntry = meta.ledgerByKey.get(`${entry.slug}@${entry.version}`);
  if (!ledgerEntry) throw new Error(`${entry.slug}@${entry.version} is absent from registry/releases.json`);
  if (ledgerEntry.package !== entry.sha256.package || ledgerEntry.manifest !== entry.sha256.manifest) {
    throw new Error(`${entry.slug}@${entry.version} digest does not match release ledger`);
  }
  return ledgerEntry;
}

export function verifySelectedPackageBytes(
  entry: TeamCatalogEntry,
  ledgerEntry: ReleaseLedgerEntry,
  pkgBytes: Uint8Array,
): PackageDocument {
  if (pkgBytes.byteLength > REGISTRY_LIMITS.packageBytes) {
    throw new Error(`${entry.package} exceeds size limit (${pkgBytes.byteLength} > ${REGISTRY_LIMITS.packageBytes})`);
  }
  const actualSha = sha256BytesHex(pkgBytes);
  if (actualSha !== entry.sha256?.package || actualSha !== ledgerEntry.package) {
    throw new Error(`SHA-256 mismatch for ${entry.package}`);
  }
  // Parse as untrusted file format: author/publisher claims remain unverified metadata without independent signing.
  const pkgDoc: PackageDocument = parsePackageDocument(decodeStrictUtf8(pkgBytes), { trust: "file" });
  if (pkgDoc.package.id !== entry.slug) throw new Error(`${entry.package} id mismatch`);
  if (pkgDoc.package.release !== entry.version) throw new Error(`${entry.package} release mismatch`);
  if (pkgDoc.package.agents.length !== entry.members) throw new Error(`${entry.package} agent count mismatch`);
  if ((pkgDoc.package.routines ?? []).some((routine) => routine.enabledAfterInstall !== false)) {
    throw new Error(`${entry.package} routine enabledAfterInstall must be false`);
  }
  const pkgAuthor = pkgDoc.package.author;
  const catAuthor = entry.author!;
  if (
    pkgAuthor.name !== catAuthor.name ||
    (pkgAuthor.github?.toLowerCase() ?? "") !== (catAuthor.github?.toLowerCase() ?? "") ||
    (pkgAuthor.url ?? "") !== (catAuthor.url ?? "")
  ) {
    throw new Error(`${entry.package} author does not match catalog entry`);
  }
  const expectedSkillNames = new Set(entry.skills.map((p) => p.split("/").slice(-2, -1)[0]!));
  const pkgSkillNames = new Set((pkgDoc.package.skills?.entries ?? []).map((s) => s.name));
  if (expectedSkillNames.size !== pkgSkillNames.size || ![...expectedSkillNames].every((n) => pkgSkillNames.has(n))) {
    throw new Error(`${entry.slug} catalog skills do not match bundled package skills`);
  }
  return pkgDoc;
}

export function verifySelectedManifestBytes(
  entry: TeamCatalogEntry,
  ledgerEntry: ReleaseLedgerEntry,
  manifestBytes: Uint8Array,
): ParsedTeamManifest {
  if (manifestBytes.byteLength > REGISTRY_LIMITS.manifestBytes) {
    throw new Error(`${entry.manifest} exceeds size limit (${manifestBytes.byteLength} > ${REGISTRY_LIMITS.manifestBytes})`);
  }
  const actualSha = sha256BytesHex(manifestBytes);
  if (actualSha !== entry.sha256?.manifest || actualSha !== ledgerEntry.manifest) {
    throw new Error(`SHA-256 mismatch for ${entry.manifest}`);
  }
  const parsedManifest: ParsedTeamManifest = parseTeamManifest(strictJsonParse(decodeStrictUtf8(manifestBytes)) as TeamManifestInput);
  if (parsedManifest.team.members.length !== entry.members) {
    throw new Error(`${entry.manifest} member count mismatch`);
  }
  return parsedManifest;
}

/** Verify a pinned snapshot of catalog, ledger, official/revoked lists, packages, manifests, skills and avatars. */
export function verifyRegistrySnapshot(input: {
  repositoryUrl: string;
  catalogBytes: Uint8Array;
  officialBytes: Uint8Array;
  revokedBytes: Uint8Array;
  releasesBytes: Uint8Array;
  readFile: (relativePath: string) => Uint8Array | null;
}): RegistrySnapshotVerification {
  const { meta, metadataBytes } = verifyRegistryMetadata(input);
  let aggregateBytes = metadataBytes;
  const consumeBytes = (bytes: Uint8Array, cap: number, label: string) => {
    if (bytes.byteLength > cap) throw new Error(`${label} exceeds size limit (${bytes.byteLength} > ${cap})`);
    aggregateBytes += bytes.byteLength;
    if (aggregateBytes > REGISTRY_LIMITS.maxAggregateBytes) {
      throw new Error(`Registry snapshot exceeds aggregate byte cap (${REGISTRY_LIMITS.maxAggregateBytes})`);
    }
  };

  let bots = 0;
  let skillRefs = 0;
  let verifiedDigests = 0;
  const uniqueSkillPaths = new Set<string>();

  for (const entry of meta.catalog.teams) {
    const ledgerEntry = verifyCatalogEntryMetadata(entry, meta);

    const pkgBytes = input.readFile(entry.package!);
    if (!pkgBytes) throw new Error(`Missing package file: ${entry.package}`);
    consumeBytes(pkgBytes, REGISTRY_LIMITS.packageBytes, entry.package!);
    const pkgDoc = verifySelectedPackageBytes(entry, ledgerEntry, pkgBytes);
    verifiedDigests += 1;
    bots += pkgDoc.package.agents.length;

    const manifestBytes = input.readFile(entry.manifest);
    if (!manifestBytes) throw new Error(`Missing manifest file: ${entry.manifest}`);
    consumeBytes(manifestBytes, REGISTRY_LIMITS.manifestBytes, entry.manifest);
    verifySelectedManifestBytes(entry, ledgerEntry, manifestBytes);
    verifiedDigests += 1;

    for (const skillPath of entry.skills) {
      const skillBytes = input.readFile(skillPath);
      if (!skillBytes) throw new Error(`Missing skill file: ${skillPath}`);
      consumeBytes(skillBytes, REGISTRY_LIMITS.skillBytes, skillPath);
      const parsedSkill = parseSkillMd(decodeStrictUtf8(skillBytes));
      if ("error" in parsedSkill) throw new Error(`Invalid skill ${skillPath}: ${parsedSkill.error}`);
      uniqueSkillPaths.add(skillPath);
    }
    skillRefs += pkgDoc.package.agents.reduce((sum, agent) => sum + (agent.skills?.length ?? 0), 0);

    for (const avatar of entry.avatars ?? []) {
      if (!avatar.picture) continue;
      const avatarBytes = input.readFile(avatar.picture);
      if (!avatarBytes) throw new Error(`Missing avatar file: ${avatar.picture}`);
      consumeBytes(avatarBytes, REGISTRY_LIMITS.avatarBytes, avatar.picture);
      if (avatar.pictureSha256 && sha256BytesHex(avatarBytes) !== avatar.pictureSha256) {
        throw new Error(`SHA-256 mismatch for ${avatar.picture}`);
      }
      if (avatar.pictureSha256) verifiedDigests += 1;
    }
  }

  return {
    templates: meta.catalog.teams.length,
    bots,
    skillRefs,
    uniqueSkills: uniqueSkillPaths.size,
    verifiedDigests,
    revokedEntries: meta.revoked.revoked.length,
    aggregateBytes,
  };
}

export { PACKAGE_V1_VERSION };
