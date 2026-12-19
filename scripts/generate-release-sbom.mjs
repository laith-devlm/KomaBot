// Generate a deterministic CycloneDX 1.5 release SBOM covering locked npm
// dependencies and pinned native/browser distribution components.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";
import { browserBundleSpec, CHROME_VERSION, SUPPORTED_BROWSER_TARGETS } from "../server/browser-bundle-release.ts";
import { CLOUDFLARED_ASSETS, CLOUDFLARED_VERSION } from "./prepare-cloudflared.mjs";
import { LINUX_CUA_RELEASE } from "./cua-linux-release.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function deterministicUuid(seed) {
  const hex = sha256Hex(seed).slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const value = hex.join("");
  return `urn:uuid:${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20, 32)}`;
}

export function parseNpmPackageKey(key) {
  const splitAt = key.lastIndexOf("@");
  if (splitAt <= 0 || splitAt === key.length - 1) return null;
  const name = key.slice(0, splitAt);
  const version = key.slice(splitAt + 1);
  if (name.startsWith("@")) {
    const slash = name.indexOf("/");
    if (slash <= 1 || slash === name.length - 1) return null;
    return { group: name.slice(0, slash), name: name.slice(slash + 1), fullName: name, version };
  }
  return { group: undefined, name, fullName: name, version };
}

function npmPurl(parsed) {
  return parsed.group
    ? `pkg:npm/${encodeURIComponent(parsed.group)}/${encodeURIComponent(parsed.name)}@${encodeURIComponent(parsed.version)}`
    : `pkg:npm/${encodeURIComponent(parsed.name)}@${encodeURIComponent(parsed.version)}`;
}

function integrityToCdxHash(integrity) {
  if (typeof integrity !== "string") return [];
  const match = /^(sha512|sha384|sha256)-([A-Za-z0-9+/=]+)$/.exec(integrity.trim());
  if (!match) return [];
  const algMap = { sha512: "SHA-512", sha384: "SHA-384", sha256: "SHA-256" };
  return [{ alg: algMap[match[1]], content: Buffer.from(match[2], "base64").toString("hex") }];
}

export function buildReleaseSbom({
  repoRoot = root,
  commit = process.env.GITHUB_SHA ?? "unknown",
  repository = process.env.GITHUB_REPOSITORY ?? "laith-devlm/KomaBot",
  versionOverride,
} = {}) {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  const lockText = readFileSync(join(repoRoot, "pnpm-lock.yaml"), "utf8");
  const lock = parse(lockText);
  const version = versionOverride ?? pkg.version;
  const lockSha256 = sha256Hex(lockText);

  const rootRef = `pkg:github/${repository}@${version}`;
  const components = [];
  const seenRefs = new Set();

  const addComponent = (component) => {
    if (seenRefs.has(component["bom-ref"])) return;
    seenRefs.add(component["bom-ref"]);
    components.push(component);
  };

  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const parsed = parseNpmPackageKey(key);
    if (!parsed) continue;
    const purl = npmPurl(parsed);
    const hashes = integrityToCdxHash(entry?.resolution?.integrity);
    addComponent({
      type: "library",
      "bom-ref": purl,
      ...(parsed.group ? { group: parsed.group } : {}),
      name: parsed.name,
      version: parsed.version,
      purl,
      ...(hashes.length ? { hashes } : {}),
      properties: [{ name: "komabot:source", value: "pnpm-lock.yaml" }],
    });
  }

  for (const target of SUPPORTED_BROWSER_TARGETS) {
    const spec = browserBundleSpec(target);
    addComponent({
      type: "application",
      "bom-ref": `pkg:generic/agent-browser-${target}@${spec.engine.version}`,
      group: "vercel-labs",
      name: `agent-browser-${target}`,
      version: spec.engine.version,
      hashes: [{ alg: "SHA-256", content: spec.engine.sha256 }],
      licenses: [{ license: { id: "Apache-2.0" } }],
      externalReferences: [{ type: "distribution", url: spec.engine.url }],
      properties: [
        { name: "komabot:component-kind", value: "bundled-browser-engine" },
        { name: "komabot:target", value: target },
        { name: "komabot:asset-bytes", value: String(spec.engine.bytes) },
      ],
    });
    addComponent({
      type: "application",
      "bom-ref": `pkg:generic/chrome-headless-shell-${target}@${CHROME_VERSION}`,
      group: "chromium",
      name: `chrome-headless-shell-${target}`,
      version: CHROME_VERSION,
      hashes: [{ alg: "SHA-256", content: spec.chrome.sha256 }],
      externalReferences: [{ type: "distribution", url: spec.chrome.url }],
      properties: [
        { name: "komabot:component-kind", value: "bundled-browser-runtime" },
        { name: "komabot:target", value: target },
        { name: "komabot:executable-sha256", value: spec.chrome.executableSha256 },
        { name: "komabot:notice-coverage", value: "Bundled LICENSE.headless_shell and third_party/browser/RECIPIENT-NOTICES.txt; Chromium FFmpeg/MPL/hyphenation review status tracked in RECIPIENT-NOTICES.txt" },
      ],
    });
  }

  for (const [target, asset] of Object.entries(CLOUDFLARED_ASSETS)) {
    addComponent({
      type: "application",
      "bom-ref": `pkg:generic/cloudflared-${target}@${CLOUDFLARED_VERSION}`,
      group: "cloudflare",
      name: `cloudflared-${target}`,
      version: CLOUDFLARED_VERSION,
      hashes: [{ alg: "SHA-256", content: asset.binarySha256 }],
      licenses: [{ license: { id: "Apache-2.0" } }],
      externalReferences: [
        { type: "distribution", url: `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/${asset.name}` },
      ],
      properties: [
        { name: "komabot:component-kind", value: "bundled-tunnel-connector" },
        { name: "komabot:target", value: target },
        { name: "komabot:archive-sha256", value: asset.sha256 },
      ],
    });
  }

  addComponent({
    type: "application",
    "bom-ref": `pkg:generic/cua-driver-linux-x64@${LINUX_CUA_RELEASE.version}`,
    group: "trycua",
    name: "cua-driver-linux-x64",
    version: LINUX_CUA_RELEASE.version,
    hashes: [{ alg: "SHA-256", content: LINUX_CUA_RELEASE.archiveSha256 }],
    licenses: [{ license: { id: "MIT" } }],
    externalReferences: [{ type: "distribution", url: LINUX_CUA_RELEASE.url }],
    properties: [
      { name: "komabot:component-kind", value: "bundled-cua-runtime" },
      { name: "komabot:driver-sha256", value: LINUX_CUA_RELEASE.driverSha256 },
      { name: "komabot:cursor-theme-sha256", value: LINUX_CUA_RELEASE.cursorThemeSha256 },
      { name: "komabot:detailed-sbom", value: "third_party/cua-driver/SBOM.cdx.json" },
    ],
  });

  const cuaSdkVersion = String(pkg.dependencies?.["@trycua/cua-driver"] ?? "unknown");
  for (const [target, sha256, file] of [
    ["darwin-universal", "7dff49530847419828770a1737788cd50642026c0d679a9a4ef383259db94ac5", `cua-driver-rs-${cuaSdkVersion}-darwin-universal-binary.tar.gz`],
    ["win32-x64", "949927b4cb0519c6fb1377878d67d79a8d6fae7bc56cbed17c7aa26448d82cb5", `cua-driver-rs-${cuaSdkVersion}-windows-x86_64-binary.zip`],
  ]) {
    addComponent({
      type: "application",
      "bom-ref": `pkg:generic/cua-driver-${target}@${cuaSdkVersion}`,
      group: "trycua",
      name: `cua-driver-${target}`,
      version: cuaSdkVersion,
      hashes: [{ alg: "SHA-256", content: sha256 }],
      licenses: [{ license: { id: "MIT" } }],
      externalReferences: [
        { type: "distribution", url: `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${cuaSdkVersion}/${file}` },
      ],
      properties: [{ name: "komabot:component-kind", value: "bundled-cua-runtime" }],
    });
  }

  components.sort((a, b) => a["bom-ref"].localeCompare(b["bom-ref"]));

  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: deterministicUuid(`${repository}@${version}:${commit}:${lockSha256}`),
    version: 1,
    metadata: {
      component: {
        type: "application",
        "bom-ref": rootRef,
        name: "KomaBot",
        version,
        licenses: [{ license: { id: "Apache-2.0" } }],
        externalReferences: [
          { type: "vcs", url: `https://github.com/${repository}` },
        ],
        properties: [
          { name: "komabot:commit", value: commit },
          { name: "komabot:pnpm-lock-sha256", value: lockSha256 },
          { name: "komabot:coverage-scope", value: "Covers root pnpm-lock.yaml npm packages and pinned native executables (agent-browser, chrome-headless-shell, cloudflared, cua-driver)." },
          { name: "komabot:coverage-limitations", value: "Transitive Rust crates for Linux CUA are cataloged in third_party/cua-driver/SBOM.cdx.json; Windows agent-browser Rust/dashboard inventories are in third_party/browser/RUST-COMPONENTS.txt and DASHBOARD-COMPONENTS.txt; Chromium internal third-party components are in bundled LICENSE.headless_shell; Electron framework internals are covered by the locked electron npm package." },
        ],
      },
    },
    components,
    dependencies: [
      {
        ref: rootRef,
        dependsOn: components.map((component) => component["bom-ref"]),
      },
    ],
  };
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if ((flag === "--output" || flag === "--commit" || flag === "--repo" || flag === "--version") && argv[i + 1]) {
      options[flag.slice(2)] = argv[++i];
    } else {
      throw new Error("Usage: node scripts/generate-release-sbom.mjs --output PATH [--commit SHA] [--repo OWNER/REPO] [--version X.Y.Z]");
    }
  }
  if (!options.output) throw new Error("--output is required");
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = parseArgs(process.argv.slice(2));
  const bom = buildReleaseSbom({
    commit: options.commit,
    repository: options.repo,
    versionOverride: options.version,
  });
  const outputPath = resolve(options.output);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(bom, null, 2)}\n`);
  console.log(`SBOM written: ${outputPath} (${bom.components.length} components)`);
}
