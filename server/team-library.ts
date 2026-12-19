import type { JsonValue } from "./schema.ts";
import {
  isBotPackage,
  parseBotPackage,
  parsePackageDocument,
  upgradeV1,
  type PackageDocument,
  type ParsedBotPackage,
} from "./bot-package.ts";
import { PACKAGE_V1_VERSION } from "../shared/package-format.ts";
import { decodeStrictUtf8, strictJsonParse, StrictParseError } from "../shared/strict-parse.ts";
import { parseTeamManifest, type ParsedTeamManifest } from "./team-manifest.ts";
import {
  parseTeamCatalog as parseRegistryCatalog,
  isRevokedEntry,
  REGISTRY_LIMITS,
  sha256BytesHex,
  verifyCatalogEntryMetadata,
  verifyCatalogEntryTrust,
  verifyRegistryMetadata,
  verifySelectedPackageBytes,
  type TeamCatalog,
  type TeamCatalogEntry,
  type RevokedRegistry,
  type VerifiedRegistryMetadata,
} from "./team-registry.ts";

export {
  TEAM_CATALOG_FORMAT,
  REGISTRY_LIMITS,
  parseOfficialRegistry,
  parseReleasesRegistry,
  parseRevokedRegistry,
  verifyRegistrySnapshot,
  type OfficialRegistry,
  type ReleaseLedgerEntry,
  type ReleasesRegistry,
  type RevokedEntry,
  type RevokedRegistry,
  type RegistrySnapshotVerification,
  type TeamCatalog,
  type TeamCatalogEntry,
} from "./team-registry.ts";

export const TEAM_LIBRARY_REPOSITORY = "https://github.com/laith-devlm/KomaBot-teams";

const GITHUB_API = "https://api.github.com";
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_MARKDOWN_BYTES = REGISTRY_LIMITS.packageBytes;
const MAX_COMMIT_SHA_BYTES = 4096;
const MAX_GITHUB_FETCH_BYTES = REGISTRY_LIMITS.maxAggregateBytes;
const MAX_GITHUB_REQUESTS = 16;
const FETCH_TIMEOUT_MS = 15_000;
const OWNER_OR_REPO_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const HEX40 = /^[0-9a-f]{40}$/;

type Fetcher = typeof fetch;

export type ParsedShareableTeam = ParsedTeamManifest | ParsedBotPackage | PackageDocument;

export interface GithubProvenance {
  owner: string;
  repo: string;
  ref: string;
  commit: string;
  path: string;
}

export interface FetchedGithubTeamSnapshot {
  team: ParsedShareableTeam;
  rawSha256: string;
  bytes: number;
  github: GithubProvenance;
}

export function parseTeamCatalog(value: unknown): TeamCatalog {
  return parseRegistryCatalog(value, TEAM_LIBRARY_REPOSITORY);
}

interface BudgetTracker {
  requests: number;
  maxRequests: number;
  totalBytes: number;
  signal: AbortSignal;
}

async function readStreamedBytes(
  url: string,
  headers: Record<string, string>,
  maxBytes: number,
  tracker: BudgetTracker,
  fetcher: Fetcher,
  requireResponseUrl = false,
): Promise<Uint8Array> {
  if (++tracker.requests > tracker.maxRequests) {
    throw new Error("GitHub import request limit reached");
  }
  tracker.signal.throwIfAborted();
  const response = await fetcher(url, {
    headers,
    redirect: "error",
    signal: tracker.signal,
  });
  if (requireResponseUrl && (response.redirected || (response.url && response.url !== url))) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Unexpected GitHub response URL");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new Error(`GitHub returned HTTP ${response.status}`), { status: response.status });
  }
  const announced = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(announced) && announced > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new Error("The remote team file is too large");
  }
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error("The remote team file is too large");
    tracker.totalBytes += buf.byteLength;
    if (tracker.totalBytes > MAX_GITHUB_FETCH_BYTES) throw new Error("GitHub import byte limit reached");
    return buf;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      tracker.signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      tracker.totalBytes += chunk.value.byteLength;
      if (size > maxBytes || tracker.totalBytes > MAX_GITHUB_FETCH_BYTES) {
        throw new Error("The remote team file is too large");
      }
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}

async function fetchJsonBytes(url: string, maxBytes: number, tracker: BudgetTracker, fetcher: Fetcher, requireResponseUrl = false): Promise<{ value: JsonValue; sha256: string; bytes: number }> {
  const bytes = await readStreamedBytes(url, { accept: "application/json, text/plain;q=0.9" }, maxBytes, tracker, fetcher, requireResponseUrl);
  let text: string;
  try {
    text = decodeStrictUtf8(bytes);
    return {
      value: strictJsonParse(text) as JsonValue,
      sha256: sha256BytesHex(bytes),
      bytes: bytes.byteLength,
    };
  } catch (error) {
    if (error instanceof StrictParseError) {
      throw new Error(`GitHub returned invalid or unsafe JSON (${error.message})`);
    }
    throw new Error("GitHub did not return valid JSON");
  }
}

async function fetchMarkdownBytes(url: string, maxBytes: number, tracker: BudgetTracker, fetcher: Fetcher): Promise<{ text: string; sha256: string; bytes: number }> {
  const bytes = await readStreamedBytes(url, { accept: "text/markdown, text/plain;q=0.9" }, maxBytes, tracker, fetcher);
  try {
    return {
      text: decodeStrictUtf8(bytes),
      sha256: sha256BytesHex(bytes),
      bytes: bytes.byteLength,
    };
  } catch {
    throw new Error("GitHub did not return valid UTF-8 Markdown");
  }
}

const TEAM_LIBRARY_PARTS = new URL(TEAM_LIBRARY_REPOSITORY).pathname.split("/").filter(Boolean).map((part) => part.toLowerCase());
const TEAM_LIBRARY_OWNER = TEAM_LIBRARY_PARTS[0]!;
const TEAM_LIBRARY_REPO = TEAM_LIBRARY_PARTS[1]!;

export async function resolveApprovedWithdrawalCommit(fetcher: Fetcher = fetch): Promise<string> {
  const base = "https://api.github.com/repos/laith-devlm/KomaBot-teams/git";
  const tracker: BudgetTracker = { requests: 0, maxRequests: 1, totalBytes: 0, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) };
  const { value } = await fetchJsonBytes(`${base}/ref/heads/main`, MAX_COMMIT_SHA_BYTES, tracker, fetcher, true);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid registry ref");
  const ref = value as Record<string, JsonValue>;
  const object = ref.object;
  if (ref.ref !== "refs/heads/main" || ref.url !== `${base}/refs/heads/main` || !object || typeof object !== "object" || Array.isArray(object)) throw new Error("Invalid registry ref");
  const target = object as Record<string, JsonValue>;
  if (target.type !== "commit" || typeof target.sha !== "string" || !HEX40.test(target.sha) || target.url !== `${base}/commits/${target.sha}`) throw new Error("Invalid registry ref target");
  return target.sha;
}

/** Commit-pinned verified registry fetch seam; checks ledger/tier/revocation/author without claiming independent signing authority. */
async function fetchVerifiedRegistry(
  fetcher: Fetcher,
  options: { commit?: string; maxRequests?: number; withdrawalEvidence?: boolean } = {},
): Promise<{ commit: string; meta: VerifiedRegistryMetadata; tracker: BudgetTracker; revokedDigest: string }> {
  const tracker: BudgetTracker = {
    requests: 0,
    maxRequests: options.maxRequests ?? MAX_GITHUB_REQUESTS,
    totalBytes: 0,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  };
  const requestedCommit = options.commit?.toLowerCase();
  if (requestedCommit !== undefined && !HEX40.test(requestedCommit)) {
    throw new Error("Pinned registry commit must be a 40-character hex SHA");
  }
  const commit = requestedCommit ?? (await resolveGithubCommit(TEAM_LIBRARY_OWNER, TEAM_LIBRARY_REPO, "HEAD", tracker, fetcher));
  const rawBase = `https://raw.githubusercontent.com/${TEAM_LIBRARY_OWNER}/${TEAM_LIBRARY_REPO}/${commit}`;
  const [catalogBytes, officialBytes, revokedBytes, releasesBytes] = await Promise.all([
    readStreamedBytes(`${rawBase}/catalog.json`, { accept: "application/json" }, REGISTRY_LIMITS.catalogBytes, tracker, fetcher),
    readStreamedBytes(`${rawBase}/registry/official.json`, { accept: "application/json" }, REGISTRY_LIMITS.registryFileBytes, tracker, fetcher),
    readStreamedBytes(`${rawBase}/registry/revoked.json`, { accept: "application/json" }, REGISTRY_LIMITS.registryFileBytes, tracker, fetcher),
    readStreamedBytes(`${rawBase}/registry/releases.json`, { accept: "application/json" }, REGISTRY_LIMITS.registryFileBytes, tracker, fetcher),
  ]);
  const { meta } = verifyRegistryMetadata({
    repositoryUrl: TEAM_LIBRARY_REPOSITORY,
    catalogBytes,
    officialBytes,
    revokedBytes,
    releasesBytes,
  });
  for (const entry of meta.catalog.teams) {
    if (options.withdrawalEvidence) verifyCatalogEntryTrust(entry, meta);
    else verifyCatalogEntryMetadata(entry, meta);
  }
  return { commit, meta, tracker, revokedDigest: sha256BytesHex(revokedBytes) };
}

export async function fetchVerifiedRegistryWithdrawals(
  commit: string,
  fetcher: Fetcher = fetch,
): Promise<{ repository: string; commit: string; revoked: RevokedRegistry; evidenceDigest: string; withdrawnDigests: string[] }> {
  if (typeof commit !== "string" || !HEX40.test(commit.toLowerCase())) {
    throw new Error("Pinned registry commit must be a 40-character hex SHA");
  }
  const snapshot = await fetchVerifiedRegistry(fetcher, { commit, withdrawalEvidence: true });
  const withdrawnDigests = [...new Set(snapshot.meta.ledger.releases
    .filter((row) => isRevokedEntry({ slug: row.slug, version: row.release, sha256: { package: row.package } }, snapshot.meta.revoked))
    .flatMap((row) => [row.package, row.manifest]))];
  return { repository: TEAM_LIBRARY_REPOSITORY, commit: snapshot.commit, revoked: snapshot.meta.revoked, evidenceDigest: snapshot.revokedDigest, withdrawnDigests };
}

async function fetchVerifiedEntryPackage(
  commit: string,
  entry: TeamCatalogEntry,
  meta: VerifiedRegistryMetadata,
  tracker: BudgetTracker,
  fetcher: Fetcher,
  verifiedLedger?: ReturnType<typeof verifyCatalogEntryMetadata>,
): Promise<PackageDocument> {
  const ledgerEntry = verifiedLedger ?? verifyCatalogEntryMetadata(entry, meta);
  const rawUrl = `https://raw.githubusercontent.com/${TEAM_LIBRARY_OWNER}/${TEAM_LIBRARY_REPO}/${commit}/${entry.package!}`;
  const rawBytes = await readStreamedBytes(
    rawUrl,
    { accept: "text/markdown, text/plain;q=0.9" },
    REGISTRY_LIMITS.packageBytes,
    tracker,
    fetcher,
  );
  return verifySelectedPackageBytes(entry, ledgerEntry, rawBytes);
}

export interface VerifiedRegistryPackage {
  identity: {
    repository: string;
    commit: string;
    slug: string;
    release: string;
    sha256: string;
    assurance: "unsigned-registry-verified";
  };
  document: PackageDocument;
}

export async function fetchVerifiedRegistryPackage(
  slug: string,
  commit: string,
  fetcher: Fetcher = fetch,
): Promise<VerifiedRegistryPackage> {
  if (typeof commit !== "string" || !HEX40.test(commit.toLowerCase())) {
    throw new Error("Pinned registry commit must be a 40-character hex SHA");
  }
  const snapshot = await fetchVerifiedRegistry(fetcher, { commit });
  const entry = snapshot.meta.catalog.teams.find((candidate) => candidate.slug === slug);
  if (!entry) throw Object.assign(new Error("This team is not listed in the pinned registry."), { code: "registry_team_not_found" });
  const ledger = verifyCatalogEntryMetadata(entry, snapshot.meta);
  const document = await fetchVerifiedEntryPackage(snapshot.commit, entry, snapshot.meta, snapshot.tracker, fetcher, ledger);
  return {
    identity: {
      repository: TEAM_LIBRARY_REPOSITORY,
      commit: snapshot.commit,
      slug: entry.slug,
      release: ledger.release,
      sha256: ledger.package,
      assurance: "unsigned-registry-verified",
    },
    document,
  };
}

export async function fetchTeamCatalog(
  fetcher: Fetcher = fetch,
  options: { commit?: string } = {},
): Promise<TeamCatalog> {
  const { meta } = await fetchVerifiedRegistry(fetcher, options);
  return meta.catalog;
}

function parseShareable(value: JsonValue | string): ParsedShareableTeam {
  if (typeof value === "string") return parseBotPackage(value);
  if (!isBotPackage(value)) return parseTeamManifest(value);
  // Remote and file imports never carry trusted publisher authority.
  return (value as { version?: unknown }).version === 1 ? parseBotPackage(value) : parsePackageDocument(value, { trust: "file" });
}

async function fetchShareableWithMeta(
  url: string,
  tracker: BudgetTracker,
  fetcher: Fetcher,
): Promise<{ team: ParsedShareableTeam; rawSha256: string; bytes: number }> {
  if (url.endsWith(".md")) {
    const md = await fetchMarkdownBytes(url, MAX_MARKDOWN_BYTES, tracker, fetcher);
    return { team: parseBotPackage(md.text), rawSha256: md.sha256, bytes: md.bytes };
  }
  const json = await fetchJsonBytes(url, MAX_MANIFEST_BYTES, tracker, fetcher);
  return { team: parseShareable(json.value), rawSha256: json.sha256, bytes: json.bytes };
}

export async function fetchLibraryTeam(
  slug: string,
  fetcher: Fetcher = fetch,
  options: { commit?: string } = {},
): Promise<PackageDocument> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error("That team name is invalid");
  const { commit, meta, tracker } = await fetchVerifiedRegistry(fetcher, options);
  const entry = meta.catalog.teams.find((team) => team.slug === slug);
  if (!entry) throw Object.assign(new Error("That library team was not found"), { status: 404 });
  return fetchVerifiedEntryPackage(commit, entry, meta, tracker, fetcher);
}

const MAX_CHIEF_TEAMS = 30;
const MAX_ROLE_TEXT = 280;

export interface LibraryRole { name: string; title: string; does?: string; lead?: true }
export interface LibraryTeamRoles { name: string; summary: string; roles: LibraryRole[] }

const oneLine = (value: string, max: number): string => {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

function libraryRoles(team: ParsedShareableTeam): LibraryRole[] {
  const role = (member: { name: string; title?: string; description?: string }, lead: boolean): LibraryRole => ({
    name: member.name,
    title: member.title?.trim() || "Specialist",
    ...(member.description?.trim() ? { does: oneLine(member.description, MAX_ROLE_TEXT) } : {}),
    ...(lead ? { lead: true as const } : {}),
  });
  if (!("package" in team)) return team.team.members.map((member) => role(member, false));
  const pkg = team.version === PACKAGE_V1_VERSION ? upgradeV1(team).package : team.package;
  return pkg.agents.map((agent) => role(agent, agent.key === pkg.team?.leader));
}

export async function libraryTeamRoles(
  fetcher: Fetcher = fetch,
  options: { commit?: string } = {},
): Promise<LibraryTeamRoles[]> {
  const { commit, meta, tracker } = await fetchVerifiedRegistry(fetcher, {
    ...options,
    maxRequests: 5 + MAX_CHIEF_TEAMS,
  });
  return Promise.all(
    meta.catalog.teams.slice(0, MAX_CHIEF_TEAMS).map(async (entry) => ({
      name: entry.name,
      summary: entry.summary,
      roles: libraryRoles(await fetchVerifiedEntryPackage(commit, entry, meta, tracker, fetcher)),
    })),
  );
}

function safeSegment(value: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(value) && value !== "." && value !== "..";
}

export function isBlockedTeamLibraryRepo(owner: string, repo: string): boolean {
  return owner.toLowerCase() === TEAM_LIBRARY_OWNER && repo.replace(/\.git$/i, "").toLowerCase() === TEAM_LIBRARY_REPO;
}

const NATIVE_GITHUB_FILE = /\.(?:md|json|komapackage\.json|komateam\.json)$/;

interface ParsedGithubTarget {
  owner: string;
  repo: string;
  repoMode: boolean;
  ref?: string;
  path?: string;
}

function hasControlOrBackslash(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

export function parseGithubTeamTarget(input: string): ParsedGithubTarget {
  const trimmed = input.trim();
  if (!trimmed || hasControlOrBackslash(trimmed)) {
    throw new Error("Enter a valid GitHub URL");
  }
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(trimmed.replace(/^https?:\/\/[^/]+/i, ""))) {
    throw new Error("That GitHub path is not supported");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Enter a valid GitHub URL");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new Error("Only public HTTPS GitHub links are supported");
  }
  if (url.search || url.hash) {
    throw new Error("GitHub team URLs cannot include query parameters or fragments");
  }
  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com" && host !== "raw.githubusercontent.com") {
    throw new Error("Paste a GitHub repository, Markdown playbook, or team file link");
  }
  // Inspect raw slash segments before decoding to reject encoded traversal or slash smuggling.
  const rawSegments = url.pathname.split("/").filter(Boolean);
  const parts: string[] = [];
  for (const segment of rawSegments) {
    if (/%2f|%5c/i.test(segment)) throw new Error("That GitHub path is not supported");
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error("That GitHub path is not supported");
    }
    if (!safeSegment(decoded) || decoded.includes("/") || decoded.includes("\\")) {
      throw new Error("That GitHub path is not supported");
    }
    parts.push(decoded);
  }
  if (parts.length < 2) {
    throw new Error("Paste a GitHub repository, Markdown playbook, or team file link");
  }
  const owner = parts[0]!;
  const rawRepo = parts[1]!;
  const repo = rawRepo.replace(/\.git$/i, "");
  if (!OWNER_OR_REPO_SEGMENT.test(owner) || !OWNER_OR_REPO_SEGMENT.test(repo)) {
    throw new Error("That GitHub repository is not valid");
  }
  if (isBlockedTeamLibraryRepo(owner, repo)) {
    throw Object.assign(new Error("Community template registry installation is disabled."), {
      status: 403,
      code: "community_registry_disabled",
    });
  }

  if (host === "github.com" || host === "www.github.com") {
    if (parts.length === 2) {
      return { owner, repo, repoMode: true };
    }
    if (parts.length >= 5 && (parts[2] === "blob" || parts[2] === "raw")) {
      const ref = parts[3]!;
      const file = parts.slice(4);
      if (!file.at(-1)?.match(NATIVE_GITHUB_FILE)) {
        throw new Error("The GitHub link must point to a Markdown playbook or KomaBot JSON file");
      }
      return { owner, repo, repoMode: false, ref, path: file.join("/") };
    }
    throw new Error("Paste a GitHub repository, Markdown playbook, or KomaBot team file link");
  }

  // raw.githubusercontent.com/<owner>/<repo>/<ref>/<path...> or /refs/heads/<ref>/<path...>
  if (parts.length >= 4) {
    let refIndex = 2;
    if (parts[2] === "refs" && (parts[3] === "heads" || parts[3] === "tags") && parts.length >= 6) {
      refIndex = 4;
    }
    const ref = parts[refIndex]!;
    const file = parts.slice(refIndex + 1);
    if (!file.length || !file.at(-1)?.match(NATIVE_GITHUB_FILE)) {
      throw new Error("The GitHub link must point to a Markdown playbook or KomaBot JSON file");
    }
    return { owner, repo, repoMode: false, ref, path: file.join("/") };
  }

  throw new Error("Paste a GitHub repository, Markdown playbook, or KomaBot team file link");
}

const REPO_CANDIDATES = [
  "komabot.md",
  "team.md",
  "team.komateam.json",
  "team.komapackage.json",
] as const;

/** Canonical raw URLs for an input before commit pinning. */
export function githubManifestUrls(input: string): string[] {
  const target = parseGithubTeamTarget(input);
  if (!target.repoMode && target.ref && target.path) {
    return [`https://raw.githubusercontent.com/${target.owner}/${target.repo}/${target.ref}/${target.path}`];
  }
  return [
    ...REPO_CANDIDATES.map((file) => `https://raw.githubusercontent.com/${target.owner}/${target.repo}/main/${file}`),
    ...REPO_CANDIDATES.map((file) => `https://raw.githubusercontent.com/${target.owner}/${target.repo}/master/${file}`),
  ];
}

async function resolveGithubCommit(
  owner: string,
  repo: string,
  ref: string,
  tracker: BudgetTracker,
  fetcher: Fetcher,
): Promise<string> {
  if (HEX40.test(ref)) return ref;
  const apiUrl = `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`;
  const bytes = await readStreamedBytes(
    apiUrl,
    { accept: "application/vnd.github.sha", "user-agent": "KomaBot-teams" },
    MAX_COMMIT_SHA_BYTES,
    tracker,
    fetcher,
  );
  const sha = decodeStrictUtf8(bytes).trim().toLowerCase();
  if (!HEX40.test(sha)) {
    throw new Error("GitHub did not return a commit SHA for that ref");
  }
  return sha;
}

export async function fetchGithubTeamSnapshot(input: string, fetcher: Fetcher = fetch): Promise<FetchedGithubTeamSnapshot> {
  const target = parseGithubTeamTarget(input);
  const tracker: BudgetTracker = {
    requests: 0,
    maxRequests: MAX_GITHUB_REQUESTS,
    totalBytes: 0,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  };
  const ref = target.ref ?? "HEAD";
  const commit = await resolveGithubCommit(target.owner, target.repo, ref, tracker, fetcher);
  const candidatePaths = target.repoMode ? [...REPO_CANDIDATES] : [target.path!];

  let lastError: unknown;
  for (const path of candidatePaths) {
    const rawUrl = `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${commit}/${path}`;
    try {
      const fetched = await fetchShareableWithMeta(rawUrl, tracker, fetcher);
      return {
        team: fetched.team,
        rawSha256: fetched.rawSha256,
        bytes: fetched.bytes,
        github: { owner: target.owner, repo: target.repo, ref, commit, path },
      };
    } catch (error) {
      lastError = error;
      if ((error as { status?: number }).status !== 404) throw error;
    }
  }
  throw lastError ?? new Error("No komabot.md, team.md, or team file was found at that GitHub commit");
}

export async function fetchGithubTeam(input: string, fetcher: Fetcher = fetch): Promise<ParsedShareableTeam> {
  return (await fetchGithubTeamSnapshot(input, fetcher)).team;
}
