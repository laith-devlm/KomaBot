// One-off dependency build, not part of normal app packaging. After native
// Windows verification, publish these bytes and pin their digest in the app.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleInventory, releaseBytes } from "./browser-asset-integrity.mjs";
import { executableTarget } from "./prepare-cloudflared.mjs";

export const WINDOWS_VENDOR_VERSION = "0.36.0-komabot.2";
export const WINDOWS_VENDOR_ASSET = `agent-browser-win32-x64-${WINDOWS_VENDOR_VERSION}.exe`;
export const WINDOWS_VENDOR_TARGET = "x86_64-pc-windows-gnu";
export const WINDOWS_VENDOR_SOURCE = {
  version: "0.36.0",
  commit: "eb05921bad874cd2a1b4fa5d1149f1ed26576cae",
  asset: "agent-browser-eb05921bad874cd2a1b4fa5d1149f1ed26576cae.tar.gz",
  url: "https://codeload.github.com/vercel-labs/agent-browser/tar.gz/eb05921bad874cd2a1b4fa5d1149f1ed26576cae",
  bytes: 1904718,
  sha256: "ed24a72a5260d9c1ea454cd849c44159bac570a6939ac645e4c5bdb98a421646",
};
export const WINDOWS_VENDOR_PATCH_SHA256 = "d66c0323d28590adb65ff524af940534b560c72288bc81ca1fc6cd16278eaf42";
export const WINDOWS_VENDOR_REVISION_PATCH_SHA256 = "59dfd6bd5dcdbdbb4bacc0d62274613fc35c82f850fbe42f7f663b36bfbb1d7d";
export const WINDOWS_VENDOR_ARTWORK = [
  { path: "packages/dashboard/public/lightpanda.svg", file: "lightpanda.svg", bytes: 293, sha256: "1641ac3558c52a643b6def71d6f8926ce16fe0124fecb575e970869033eac2bd" },
  { path: "packages/dashboard/public/providers/agentcore.svg", file: "agentcore.svg", bytes: 290, sha256: "e4805a401927754f1a130921ead9d780c8af4a3bdce059b3324ad329f7993aa7" },
  { path: "packages/dashboard/public/providers/browser-use.svg", file: "browser-use.svg", bytes: 391, sha256: "9011ca44c578568a53665e66bd06ef01e2a6137ea754633a20e99f05cd0ad27e" },
  { path: "packages/dashboard/public/providers/browserbase.svg", file: "browserbase.svg", bytes: 352, sha256: "84d8d3c42f884da54cea30950533d1ebcc4920ff487caf49e6b51ad1789025b8" },
  { path: "packages/dashboard/public/providers/browserless.svg", file: "browserless.svg", bytes: 318, sha256: "a1cab2b87a210dd6b01a6cd5ff7ff008e5dd1e152e1d46e9d45a407a620ec3ca" },
  { path: "packages/dashboard/public/providers/kernel.svg", file: "kernel.svg", bytes: 489, sha256: "deb3311125789355471949bceaaf287b8b7920a900b2f8097dfb73325d33cb80" },
];
export const WINDOWS_VENDOR_WITHHELD_ARTWORK = [
  { path: "packages/dashboard/public/lightpanda.svg", bytes: 6419, sha256: "86a5aab9e747709d7214dbb85261533458f926c8cdd4e02ba57111db45626cac" },
  { path: "packages/dashboard/public/providers/agentcore.svg", bytes: 3247, sha256: "b407a03e44308d46704ab7e9eba0e14a84d704939270d07c49bea14e18035726" },
  { path: "packages/dashboard/public/providers/browser-use.svg", bytes: 33150, sha256: "c1a7d6301a1c9e4d126f93d346e5ce17ffe90a02584603bb6abcce43861cec61" },
  { path: "packages/dashboard/public/providers/browserbase.svg", bytes: 742, sha256: "dd5ecc2c06382174b7b1dd2fd90e2194b85e45d7e851339ff907e069e6f95ba9" },
  { path: "packages/dashboard/public/providers/browserless.svg", bytes: 586, sha256: "8a65b8180b78a59c78b719e199df824a635865a4146f36668a88506c4f5dca73" },
  { path: "packages/dashboard/public/providers/kernel.svg", bytes: 5801, sha256: "2621e476df9b4ed2d928619ea2c60444d60de5d9efb7cc8d40ae10cae36acaa4" },
];
export const WINDOWS_VENDOR_RUST = "1.97.1";
export const WINDOWS_VENDOR_PNPM = "11.1.3";
const repository = fileURLToPath(new URL("../", import.meta.url));
const patchPath = join(repository, "third_party/browser/agent-browser-windows-stdio.patch");
const revisionPatchPath = join(repository, "third_party/browser/agent-browser-windows-revision.patch");
const marksDirectory = join(repository, "third_party/browser/provider-marks");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function parseVendorBuildArgs(args) {
  if (args.length !== 2 || args[0] !== "--output" || !isAbsolute(args[1])) {
    throw new Error("Usage: node scripts/build-windows-browser-vendor.mjs --output ABSOLUTE_NEW_DIRECTORY");
  }
  return resolve(args[1]);
}

export function verifyVendorPatch(bytes) {
  assert.equal(digest(bytes), WINDOWS_VENDOR_PATCH_SHA256, "Windows vendor patch failed pinned SHA-256 verification");
}

export function verifyVendorRevisionPatch(bytes) {
  assert.equal(digest(bytes), WINDOWS_VENDOR_REVISION_PATCH_SHA256, "Windows vendor revision patch failed pinned SHA-256 verification");
  assert.equal(bytes.includes(Buffer.from("<svg")), false, "Revision patch must not contain artwork");
}

export function verifyVendorArtworkBytes(bytes, spec) {
  assert.equal(bytes.length, spec.bytes, `Replacement mark ${spec.file} size differs from its pin`);
  assert.equal(digest(bytes), spec.sha256, `Replacement mark ${spec.file} failed pinned SHA-256 verification`);
  assert.equal(WINDOWS_VENDOR_WITHHELD_ARTWORK.some((item) => item.sha256 === spec.sha256), false);
}

// Candidate artifacts are tested before their executable digest is committed
// to the normal release resolver. This verifies build identity and transport
// integrity, not publication approval; normal packaging never uses this path.
export function verifyVendorCandidate(provenance, bytes) {
  assert.equal(provenance.version, WINDOWS_VENDOR_VERSION);
  assert.equal(provenance.target, WINDOWS_VENDOR_TARGET);
  assert.deepEqual(provenance.source, WINDOWS_VENDOR_SOURCE);
  assert.equal(provenance.patch.sha256, WINDOWS_VENDOR_PATCH_SHA256);
  assert.equal(provenance.revision.sha256, WINDOWS_VENDOR_REVISION_PATCH_SHA256);
  assert.deepEqual(provenance.artwork.assets, WINDOWS_VENDOR_ARTWORK.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })));
  assert.equal(provenance.executable.asset, WINDOWS_VENDOR_ASSET);
  assert.equal(provenance.executable.bytes, bytes.length, "Candidate executable size differs from build provenance");
  assert.equal(provenance.executable.sha256, digest(bytes), "Candidate executable SHA-256 differs from build provenance");
}

function treeContains(directory, needle) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      if (treeContains(path, needle)) return true;
    } else if (stat.isFile() && readFileSync(path).includes(needle)) return true;
  }
  return false;
}

export const WINDOWS_VENDOR_OPEN_PACKAGES = [
  "client-only@0.0.1",
  "@open-draft/deferred-promise@2.2.0",
  "is-node-process@1.2.0",
  "strict-event-emitter@0.5.1",
];

function decodedSource(source) {
  try {
    return decodeURIComponent(source);
  } catch {
    return source;
  }
}

function packageKey(source) {
  const decoded = decodedSource(source);
  const marker = "node_modules/.pnpm/";
  const start = decoded.indexOf(marker);
  if (start < 0) return null;
  const rest = decoded.slice(start + marker.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const folder = rest.slice(0, slash);
  const scoped = folder.startsWith("@");
  const plus = scoped ? folder.indexOf("+") : -1;
  const at = folder.indexOf("@", scoped ? plus + 1 : 0);
  if (at <= 0 || (scoped && (plus <= 0 || plus >= at))) return null;
  const name = scoped ? `${folder.slice(0, plus)}/${folder.slice(plus + 1, at)}` : folder.slice(0, at);
  const version = folder.slice(at + 1).split("_")[0];
  if (!name || !version || !rest.startsWith(`${folder}/node_modules/${name}/`)) return null;
  return `${name}@${version}`;
}

// Next 16.1.1 Turbopack production maps are indexed. Sources live in
// sections[].map, including nested maps, and pnpm segments are percent-encoded.
function sourceMapSources(map) {
  const sources = [];
  const seen = new Set();
  const visit = (node) => {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node.sources)) {
      for (const source of node.sources) if (typeof source === "string") sources.push(source);
    }
    if (!Array.isArray(node.sections)) return;
    for (const section of node.sections) visit(section?.map);
  };
  visit(map);
  return sources;
}

export function packageKeys(mapFile) {
  const keys = new Set();
  for (const source of sourceMapSources(JSON.parse(readFileSync(mapFile, "utf8")))) {
    const key = packageKey(source);
    if (key) keys.add(key);
  }
  return [...keys];
}

function artworkProof(executable, dashboard, nextDirectory) {
  const needles = ["client-only", "deferred-promise", "is-node-process", "strict-event-emitter", "This module cannot be imported from a Server Component"];
  const executableHits = Object.fromEntries(needles.map((needle) => [needle, executable.includes(Buffer.from(needle))]));
  const maps = [];
  const visit = (directory) => {
    if (!existsSync(directory)) return;
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) visit(path);
      else if (name.endsWith(".map") && stat.size < 40_000_000) maps.push(path);
    }
  };
  visit(dashboard);
  visit(nextDirectory);
  const packages = new Set();
  for (const mapFile of maps) for (const key of packageKeys(mapFile)) packages.add(key);
  return {
    withheldArtworkAbsentFromExecutable: true,
    withheldArtworkAbsentFromDashboard: true,
    executableNeedlePresent: executableHits,
    sourceMapCount: maps.length,
    openPackagesInSourceMaps: WINDOWS_VENDOR_OPEN_PACKAGES.filter((spec) => packages.has(spec)),
  };
}

function command(file, args, cwd, { input, capture = false } = {}) {
  const result = spawnSync(file, args, {
    cwd, input, encoding: "utf8", timeout: 30 * 60_000,
    stdio: capture || input !== undefined ? ["pipe", "pipe", "pipe"] : "inherit",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER: "x86_64-w64-mingw32-gcc" },
  });
  if (result.error || result.status !== 0) throw new Error(`${file} ${args.join(" ")} failed: ${result.error?.message ?? result.stderr ?? result.status}`);
  return result.stdout?.trim() ?? "";
}

export async function buildWindowsBrowserVendor(output) {
  assert.equal(process.platform, "linux", "Build this dependency on the reviewed Linux GNU cross-compiler runner");
  assert.equal(process.arch, "x64", "The reviewed build runner is Linux x64");
  assert(Number(process.versions.node.split(".")[0]) >= 24, "Node 24 or later is required");
  assert(isAbsolute(output) && !existsSync(output), "Output must be a new absolute directory; existing artifacts are never overwritten");
  const patch = readFileSync(patchPath);
  const revision = readFileSync(revisionPatchPath);
  verifyVendorPatch(patch);
  verifyVendorRevisionPatch(revision);
  const marks = WINDOWS_VENDOR_ARTWORK.map((spec) => {
    const bytes = readFileSync(join(marksDirectory, spec.file));
    verifyVendorArtworkBytes(bytes, spec);
    return { ...spec, body: bytes };
  });
  const rust = command("rustc", ["--version"], repository, { capture: true });
  const cargo = command("cargo", ["--version"], repository, { capture: true });
  const mingw = command("x86_64-w64-mingw32-gcc", ["--version"], repository, { capture: true }).split("\n")[0];
  const linker = command("x86_64-w64-mingw32-ld", ["--version"], repository, { capture: true }).split("\n")[0];
  assert(rust.startsWith(`rustc ${WINDOWS_VENDOR_RUST} `), `Expected Rust ${WINDOWS_VENDOR_RUST}, got ${rust}`);
  assert(cargo.startsWith(`cargo ${WINDOWS_VENDOR_RUST} `), `Expected Cargo ${WINDOWS_VENDOR_RUST}, got ${cargo}`);
  const scratch = mkdtempSync(join(tmpdir(), "komabot-browser-vendor-"));
  try {
    const source = join(scratch, "source");
    mkdirSync(source);
    const archive = join(scratch, WINDOWS_VENDOR_SOURCE.asset);
    writeFileSync(archive, await releaseBytes(WINDOWS_VENDOR_SOURCE));
    command("tar", ["-xzf", archive, "--strip-components=1", "-C", source], scratch);
    command("git", ["apply", "--check", "-"], source, { input: patch });
    command("git", ["apply", "--whitespace=error-all", "-"], source, { input: patch });
    command("git", ["apply", "--check", "-"], source, { input: revision });
    command("git", ["apply", "--whitespace=error-all", "-"], source, { input: revision });
    const withheld = WINDOWS_VENDOR_WITHHELD_ARTWORK.map((spec) => {
      const original = readFileSync(join(source, spec.path));
      assert.equal(original.length, spec.bytes, `Upstream artwork ${spec.path} size differs from the withheld pin`);
      assert.equal(digest(original), spec.sha256, `Upstream artwork ${spec.path} is not the withheld sequence`);
      return original;
    });
    for (const mark of marks) writeFileSync(join(source, mark.path), mark.body);
    const pnpm = command("pnpm", ["--version"], source, { capture: true });
    assert.equal(pnpm, WINDOWS_VENDOR_PNPM, `Expected pnpm ${WINDOWS_VENDOR_PNPM}`);
    // Keep the real upstream dashboard: build.rs otherwise silently embeds a
    // placeholder. The frozen pnpm lock and Cargo --locked retain dependencies.
    command("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"], source);
    command("pnpm", ["--filter", "dashboard", "build"], source);
    const dashboard = join(source, "packages/dashboard/out");
    assert(!readFileSync(join(dashboard, "index.html"), "utf8").includes("Dashboard not built"));
    for (const original of withheld) assert.equal(treeContains(dashboard, original), false, "Withheld artwork remains in the dashboard output");
    for (const mark of marks) assert.equal(readFileSync(join(dashboard, mark.path.replace("packages/dashboard/public/", ""))).equals(mark.body), true);
    command("cargo", ["build", "--locked", "--release", "--manifest-path", "cli/Cargo.toml", "--target", WINDOWS_VENDOR_TARGET], source);
    const binary = join(source, "cli/target", WINDOWS_VENDOR_TARGET, "release/agent-browser.exe");
    const bytes = readFileSync(binary);
    assert.equal(executableTarget(bytes), "win32-x64", "Vendor build did not produce a Windows x64 executable");
    mkdirSync(output, { recursive: true });
    const asset = WINDOWS_VENDOR_ASSET;
    copyFileSync(binary, join(output, asset));
    const testArtifacts = command("cargo", ["test", "--bin", "agent-browser", "--locked", "--release", "--no-run", "--message-format=json", "--manifest-path", "cli/Cargo.toml", "--target", WINDOWS_VENDOR_TARGET], source, { capture: true })
      .split("\n").map((line) => JSON.parse(line)).filter((entry) => entry.reason === "compiler-artifact" && entry.profile?.test && entry.executable);
    assert.equal(testArtifacts.length, 1, "Expected one native vendor regression-test binary");
    copyFileSync(testArtifacts[0].executable, join(output, "agent-browser-tests.exe"));
    for (const [from, to] of [
      ["LICENSE", "agent-browser-LICENSE.txt"],
      ["cli/src/native/a11y/LICENSE-axe-core.txt", "LICENSE-axe-core.txt"],
      ["cli/src/native/a11y/LICENSE-axe-core-THIRD-PARTY.txt", "LICENSE-axe-core-THIRD-PARTY.txt"],
    ]) copyFileSync(join(source, from), join(output, to));
    for (const original of withheld) assert.equal(bytes.includes(original), false, "Withheld artwork remains in the executable");
    for (const mark of marks) assert.equal(bytes.includes(mark.body), true, `Replacement mark ${mark.file} is missing from the executable`);
    copyFileSync(patchPath, join(output, "agent-browser-windows-stdio.patch"));
    copyFileSync(revisionPatchPath, join(output, "agent-browser-windows-revision.patch"));
    mkdirSync(join(output, "provider-marks"));
    for (const mark of marks) copyFileSync(join(marksDirectory, mark.file), join(output, "provider-marks", mark.file));
    copyFileSync(join(repository, "third_party/browser/README.md"), join(output, "README.md"));
    copyFileSync(join(repository, "third_party/browser/RECIPIENT-NOTICES.txt"), join(output, "RECIPIENT-NOTICES.txt"));
    const provenance = {
      schemaVersion: 1,
      status: "candidate",
      version: WINDOWS_VENDOR_VERSION,
      releaseTag: `browser-engine-v${WINDOWS_VENDOR_VERSION}`,
      target: WINDOWS_VENDOR_TARGET,
      source: WINDOWS_VENDOR_SOURCE,
      patch: {
        file: "third_party/browser/agent-browser-windows-stdio.patch",
        upstream: "https://github.com/vercel-labs/agent-browser/pull/1781",
        commit: "81a98c349d04195396ffae6898bd375ad64280de",
        bytes: patch.length,
        sha256: WINDOWS_VENDOR_PATCH_SHA256,
        scope: "Windows handle inheritance and console-free Chrome children; no MCP reader rewrite",
      },
      revision: {
        file: "third_party/browser/agent-browser-windows-revision.patch",
        bytes: revision.length,
        sha256: WINDOWS_VENDOR_REVISION_PATCH_SHA256,
        scope: "Cargo package version 0.36.0-komabot.2 only",
      },
      artwork: {
        method: "copy",
        assets: marks.map(({ path, bytes: size, sha256 }) => ({ path, bytes: size, sha256 })),
        scope: "Original neutral provider-picker marks copied over the six embedded SVG paths. Provider labels unchanged. The old artwork bytes are not in this patch or output.",
      },
      toolchain: {
        rust,
        cargo,
        pnpm,
        node: process.version,
        mingw,
        linker,
        hostPlatform: process.platform,
        hostArch: process.arch,
      },
      buildEnvironment: {
        ci: process.env.GITHUB_ACTIONS === "true",
        repository: process.env.GITHUB_REPOSITORY ?? null,
        commit: process.env.GITHUB_SHA ?? null,
        workflow: process.env.GITHUB_WORKFLOW ?? null,
        runId: process.env.GITHUB_RUN_ID ?? null,
        runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
      },
      cargoLockSha256: digest(readFileSync(join(source, "cli/Cargo.lock"))),
      pnpmLockSha256: digest(readFileSync(join(source, "pnpm-lock.yaml"))),
      dashboardInventorySha256: digest(JSON.stringify(bundleInventory(dashboard))),
      executable: { asset, bytes: bytes.length, sha256: digest(bytes) },
    };
    writeFileSync(join(output, "provenance.json"), `${JSON.stringify(provenance, null, 2)}\n`);
    const proof = artworkProof(bytes, dashboard, join(source, "packages/dashboard/.next"));
    writeFileSync(join(output, "artwork-proof.json"), `${JSON.stringify(proof, null, 2)}\n`);
    const checksumFiles = [
      asset,
      "agent-browser-LICENSE.txt",
      "LICENSE-axe-core.txt",
      "LICENSE-axe-core-THIRD-PARTY.txt",
      "RECIPIENT-NOTICES.txt",
      "README.md",
      "agent-browser-windows-stdio.patch",
      "agent-browser-windows-revision.patch",
      ...marks.map((mark) => `provider-marks/${mark.file}`),
      "provenance.json",
      "artwork-proof.json",
    ];
    const checksums = checksumFiles
      .map((name) => `${digest(readFileSync(join(output, name)))}  ${name}`)
      .join("\n");
    writeFileSync(join(output, "SHA256SUMS.txt"), `${checksums}\n`);
    console.log(JSON.stringify(provenance, null, 2));
    return provenance;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildWindowsBrowserVendor(parseVendorBuildArgs(process.argv.slice(2)));
}
