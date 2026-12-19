// Verify final multi-platform release artifacts, updater feeds, blockmaps, and
// stable-named copies, then emit consolidated SHA256SUMS.txt and release-metadata.json.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { parse } from "yaml";

const hashOf = (file, algorithm, encoding) => createHash(algorithm).update(readFileSync(file)).digest(encoding);

export function requiredReleaseFiles(version) {
  return [
    "latest-linux.yml",
    "latest-mac.yml",
    "latest.yml",
    `KomaBot-${version}-amd64.deb`,
    `KomaBot-${version}-arm64.dmg`,
    `KomaBot-${version}-arm64.dmg.blockmap`,
    `KomaBot-${version}-arm64.zip`,
    `KomaBot-${version}-arm64.zip.blockmap`,
    `KomaBot-${version}-setup.exe`,
    `KomaBot-${version}-setup.exe.blockmap`,
    `KomaBot-${version}-x64.dmg`,
    `KomaBot-${version}-x64.dmg.blockmap`,
    `KomaBot-${version}-x64.zip`,
    `KomaBot-${version}-x64.zip.blockmap`,
    `KomaBot-${version}-x86_64.AppImage`,
    "KomaBot-amd64.deb",
    "KomaBot-intel.dmg",
    "KomaBot-setup.exe",
    "KomaBot.AppImage",
    "KomaBot.dmg",
    "SHA256SUMS-ubuntu-x64.txt",
  ];
}

export function stableCopyPairs(version) {
  return [
    [`KomaBot-${version}-arm64.dmg`, "KomaBot.dmg"],
    [`KomaBot-${version}-x64.dmg`, "KomaBot-intel.dmg"],
    [`KomaBot-${version}-setup.exe`, "KomaBot-setup.exe"],
    [`KomaBot-${version}-amd64.deb`, "KomaBot-amd64.deb"],
    [`KomaBot-${version}-x86_64.AppImage`, "KomaBot.AppImage"],
  ];
}

export function expectedFeedMap(version) {
  return new Map([
    [
      "latest-mac.yml",
      [
        `KomaBot-${version}-x64.zip`,
        `KomaBot-${version}-arm64.zip`,
        `KomaBot-${version}-x64.dmg`,
        `KomaBot-${version}-arm64.dmg`,
      ],
    ],
    ["latest.yml", [`KomaBot-${version}-setup.exe`]],
    [
      "latest-linux.yml",
      [
        `KomaBot-${version}-x86_64.AppImage`,
        `KomaBot-${version}-amd64.deb`,
      ],
    ],
  ]);
}

export function verifyBlockmap(artifactPath, blockmapPath) {
  const artifactSize = statSync(artifactPath).size;
  const map = JSON.parse(gunzipSync(readFileSync(blockmapPath)).toString("utf8"));
  assert.equal(map.version, "2", `Unexpected blockmap version for ${blockmapPath}`);
  assert(Array.isArray(map.files) && map.files.length > 0, `Empty blockmap files list for ${blockmapPath}`);
  const totalSize = map.files.reduce(
    (sum, file) => sum + (file.sizes ?? []).reduce((inner, size) => inner + size, 0),
    0,
  );
  // Zip blockmaps cover the compressed entries; NSIS/DMG single-file blockmaps match exact file size.
  if (artifactPath.endsWith(".exe") || artifactPath.endsWith(".dmg")) {
    assert.equal(totalSize, artifactSize, `Blockmap size ${totalSize} does not match ${artifactPath} (${artifactSize})`);
  } else {
    assert(totalSize > 0 && totalSize <= artifactSize, `Invalid zip blockmap total size ${totalSize} for ${artifactPath} (${artifactSize})`);
  }
}

export function verifyUpdaterFeeds(directory, version) {
  const expected = expectedFeedMap(version);
  for (const [feedName, expectedUrls] of expected) {
    const feedPath = join(directory, feedName);
    const parsed = parse(readFileSync(feedPath, "utf8"));
    assert.equal(parsed?.version, version, `${feedName}: expected version ${version}, got ${parsed?.version}`);
    assert(Array.isArray(parsed.files), `${feedName}: missing files array`);
    const actualUrls = parsed.files.map((entry) => entry.url).sort();
    assert.deepEqual(actualUrls, [...expectedUrls].sort(), `${feedName}: unexpected file URLs`);
    for (const entry of parsed.files) {
      const targetPath = join(directory, entry.url);
      const actualSize = statSync(targetPath).size;
      const actualSha512 = hashOf(targetPath, "sha512", "base64");
      assert.equal(entry.size, actualSize, `${feedName}: size mismatch for ${entry.url}`);
      assert.equal(entry.sha512, actualSha512, `${feedName}: sha512 mismatch for ${entry.url}`);
    }
    if (parsed.path) {
      const topPath = join(directory, parsed.path);
      assert.equal(parsed.sha512, hashOf(topPath, "sha512", "base64"), `${feedName}: top-level sha512 mismatch for ${parsed.path}`);
    }
  }
}

export const VALID_MAC_SIGNING = ["developer-id-signed-notarized-stapled", "unsigned"];
export const VALID_WINDOWS_SIGNING = ["authenticode-signed-timestamped", "unsigned"];
export const VALID_LINUX_SIGNING = ["sha256-and-sigstore-attestation"];

export function formatSigningDisclosure(metadata) {
  const macLine = metadata.signing.macos === "developer-id-signed-notarized-stapled"
    ? "- **macOS (arm64, x64):** Developer ID signed, Apple notarized, and stapled."
    : "- **macOS (arm64, x64):** Unsigned official build (no Apple Developer ID signature or notarization). macOS Gatekeeper will warn on first launch, and in-app Squirrel.Mac auto-updates require a signed build; verify `SHA256SUMS.txt` and GitHub build attestations before installing and update manually until signed builds are enabled.";
  const winLine = metadata.signing.windows === "authenticode-signed-timestamped"
    ? "- **Windows (x64):** Authenticode signed with an RFC 3161 timestamp."
    : "- **Windows (x64):** Unsigned official build (no Authenticode signature). Windows SmartScreen will warn on first launch; verify `SHA256SUMS.txt` and GitHub build attestations before installing.";
  const linuxLine = "- **Linux (Ubuntu 24.04 x64 `.deb`, `.AppImage`):** Verified with `SHA256SUMS.txt` and GitHub Sigstore build provenance and SBOM attestations.";
  return [
    "<!-- komabot-signing-disclosure:start -->",
    "### Verification, Signing & Notarization Status",
    "",
    macLine,
    winLine,
    linuxLine,
    "",
    `All release artifacts were built from commit \`${metadata.commit}\` and include \`SHA256SUMS.txt\`, CycloneDX SBOM (\`${metadata.notices.sbom}\`), \`release-metadata.json\`, and GitHub Sigstore attestations.`,
    "<!-- komabot-signing-disclosure:end -->",
  ].join("\n");
}

export function assembleReleaseManifest({
  assetsDir,
  version,
  commit,
  repository = "laith-devlm/KomaBot",
  sbomFilename = `KomaBot-${version}-sbom.cdx.json`,
  windowsSigned = false,
  macSigned = true,
  channel = "official",
  workflowRunId = null,
  workflowRunUrl = null,
} = {}) {
  assert.match(version ?? "", /^\d+\.\d+\.\d+$/, `Invalid version: ${version}`);
  assert.match(commit ?? "", /^[0-9a-f]{40}$/, `Invalid commit SHA: ${commit}`);
  const dir = resolve(assetsDir);
  const required = requiredReleaseFiles(version);
  if (sbomFilename) required.push(sbomFilename);

  for (const file of required) {
    const filePath = join(dir, file);
    assert(existsSync(filePath) && statSync(filePath).size > 0, `Missing or empty release asset: ${file}`);
  }
  const actualFiles = readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isFile())
    .filter((name) => name !== "SHA256SUMS.txt" && name !== "release-metadata.json")
    .sort();
  assert.deepEqual(actualFiles, [...required].sort(), "Unexpected release asset set");

  for (const [versioned, stable] of stableCopyPairs(version)) {
    assert(
      readFileSync(join(dir, versioned)).equals(readFileSync(join(dir, stable))),
      `Stable copy ${stable} differs from ${versioned}`,
    );
  }

  for (const file of actualFiles.filter((name) => name.endsWith(".blockmap"))) {
    const artifact = file.slice(0, -".blockmap".length);
    verifyBlockmap(join(dir, artifact), join(dir, file));
  }

  verifyUpdaterFeeds(dir, version);

  const inventory = actualFiles.map((name) => {
    const filePath = join(dir, name);
    return {
      name,
      bytes: statSync(filePath).size,
      sha256: hashOf(filePath, "sha256", "hex"),
      sha512: hashOf(filePath, "sha512", "base64"),
    };
  });

  const checksumLines = inventory.map((item) => `${item.sha256}  ${item.name}`).join("\n");
  const sumsPath = join(dir, "SHA256SUMS.txt");
  writeFileSync(sumsPath, `${checksumLines}\n`);

  // Self-verify the consolidated checksum manifest against the exact bytes on disk.
  for (const line of readFileSync(sumsPath, "utf8").trim().split("\n")) {
    const [expectedHash, name] = line.split("  ");
    assert.equal(hashOf(join(dir, name), "sha256", "hex"), expectedHash, `SHA256SUMS.txt mismatch for ${name}`);
  }

  const metadata = {
    schemaVersion: 1,
    product: "KomaBot",
    version,
    tag: `v${version}`,
    commit,
    repository,
    channel,
    signing: {
      macos: macSigned ? "developer-id-signed-notarized-stapled" : "unsigned",
      windows: windowsSigned ? "authenticode-signed-timestamped" : "unsigned",
      linux: "sha256-and-sigstore-attestation",
    },
    workflow: {
      runId: workflowRunId,
      runUrl: workflowRunUrl,
    },
    notices: {
      license: "LICENSE",
      notice: "NOTICE",
      sbom: sbomFilename,
      checksums: "SHA256SUMS.txt",
    },
    assets: inventory,
  };
  writeFileSync(join(dir, "release-metadata.json"), `${JSON.stringify(metadata, null, 2)}\n`);
  return metadata;
}

export function verifyStagedReleaseDraft({
  assetsDir,
  version,
  commit,
  repository = "laith-devlm/KomaBot",
  sbomFilename = `KomaBot-${version}-sbom.cdx.json`,
  windowsSigned,
  macSigned,
  channel = "official",
} = {}) {
  assert.match(version ?? "", /^\d+\.\d+\.\d+$/, `Invalid version: ${version}`);
  assert.match(commit ?? "", /^[0-9a-f]{40}$/, `Invalid commit SHA: ${commit}`);
  const dir = resolve(assetsDir);
  const required = requiredReleaseFiles(version);
  if (sbomFilename) required.push(sbomFilename);

  const sumsPath = join(dir, "SHA256SUMS.txt");
  const metaPath = join(dir, "release-metadata.json");
  assert(existsSync(sumsPath) && statSync(sumsPath).size > 0, "Missing or empty SHA256SUMS.txt");
  assert(existsSync(metaPath) && statSync(metaPath).size > 0, "Missing or empty release-metadata.json");

  for (const file of required) {
    const filePath = join(dir, file);
    assert(existsSync(filePath) && statSync(filePath).size > 0, `Missing or empty release asset: ${file}`);
  }
  const actualFiles = readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isFile())
    .filter((name) => name !== "SHA256SUMS.txt" && name !== "release-metadata.json")
    .sort();
  assert.deepEqual(actualFiles, [...required].sort(), "Unexpected release draft asset set");

  for (const [versioned, stable] of stableCopyPairs(version)) {
    assert(
      readFileSync(join(dir, versioned)).equals(readFileSync(join(dir, stable))),
      `Stable copy ${stable} differs from ${versioned}`,
    );
  }
  for (const file of actualFiles.filter((name) => name.endsWith(".blockmap"))) {
    verifyBlockmap(join(dir, file.slice(0, -".blockmap".length)), join(dir, file));
  }
  verifyUpdaterFeeds(dir, version);

  const sumEntries = new Map();
  for (const line of readFileSync(sumsPath, "utf8").trim().split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    assert(match, `Malformed SHA256SUMS.txt line: ${line}`);
    assert(!sumEntries.has(match[2]), `Duplicate SHA256SUMS.txt entry: ${match[2]}`);
    sumEntries.set(match[2], match[1]);
  }
  assert.deepEqual([...sumEntries.keys()].sort(), actualFiles, "SHA256SUMS.txt file list does not match staged draft assets");
  for (const [name, expectedHash] of sumEntries) {
    assert.equal(hashOf(join(dir, name), "sha256", "hex"), expectedHash, `SHA256SUMS.txt mismatch for ${name}`);
  }

  const metadata = JSON.parse(readFileSync(metaPath, "utf8"));
  assert.equal(metadata.schemaVersion, 1, "Unsupported release-metadata.json schemaVersion");
  assert.equal(metadata.version, version, `Draft metadata version ${metadata.version} != ${version}`);
  assert.equal(metadata.tag, `v${version}`, `Draft metadata tag ${metadata.tag} != v${version}`);
  assert.equal(metadata.commit, commit, `Draft metadata commit ${metadata.commit} != ${commit}`);
  assert.equal(metadata.repository, repository, `Draft metadata repository ${metadata.repository} != ${repository}`);
  assert.equal(metadata.channel, channel, `Draft metadata channel ${metadata.channel} != ${channel}`);

  if (typeof macSigned === "boolean") {
    assert.equal(
      metadata.signing?.macos,
      macSigned ? "developer-id-signed-notarized-stapled" : "unsigned",
      `Unexpected macOS signing state: ${metadata.signing?.macos}`,
    );
  } else {
    assert(
      VALID_MAC_SIGNING.includes(metadata.signing?.macos),
      `Unsupported macOS signing state for official release: ${metadata.signing?.macos}`,
    );
  }
  if (typeof windowsSigned === "boolean") {
    assert.equal(
      metadata.signing?.windows,
      windowsSigned ? "authenticode-signed-timestamped" : "unsigned",
      `Unexpected Windows signing state: ${metadata.signing?.windows}`,
    );
  } else {
    assert(
      VALID_WINDOWS_SIGNING.includes(metadata.signing?.windows),
      `Unsupported Windows signing state for official release: ${metadata.signing?.windows}`,
    );
  }
  assert(
    VALID_LINUX_SIGNING.includes(metadata.signing?.linux),
    `Unsupported Linux signing state: ${metadata.signing?.linux}`,
  );
  assert(Array.isArray(metadata.assets), "Draft metadata missing assets array");
  const metaMap = new Map(metadata.assets.map((item) => [item.name, item]));
  assert.deepEqual([...metaMap.keys()].sort(), actualFiles, "Draft metadata assets do not match staged draft assets");
  for (const name of actualFiles) {
    const filePath = join(dir, name);
    const entry = metaMap.get(name);
    assert.equal(entry.bytes, statSync(filePath).size, `Draft metadata byte size mismatch for ${name}`);
    assert.equal(entry.sha256, hashOf(filePath, "sha256", "hex"), `Draft metadata sha256 mismatch for ${name}`);
    assert.equal(entry.sha512, hashOf(filePath, "sha512", "base64"), `Draft metadata sha512 mismatch for ${name}`);
  }
  return metadata;
}

function parseBoolOption(flag, value) {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${flag} expects true or false, got: ${value}`);
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--windows-signed") options.windowsSigned = true;
    else if (flag === "--mac-unsigned") options.macSigned = false;
    else if (flag === "--verify-only") options.verifyOnly = true;
    else if (flag === "--expect-windows-signed" && argv[i + 1]) options.expectWindowsSigned = parseBoolOption(flag, argv[++i]);
    else if (flag === "--expect-mac-signed" && argv[i + 1]) options.expectMacSigned = parseBoolOption(flag, argv[++i]);
    else if (["--assets", "--version", "--commit", "--repo", "--sbom", "--channel", "--run-id", "--run-url", "--write-signing-notes"].includes(flag) && argv[i + 1]) {
      options[flag.slice(2)] = argv[++i];
    } else {
      throw new Error("Usage: node scripts/assemble-release-manifest.mjs --assets DIR --version X.Y.Z --commit SHA [--repo OWNER/REPO] [--sbom FILE] [--channel official|candidate] [--windows-signed] [--mac-unsigned] [--verify-only] [--expect-windows-signed true|false] [--expect-mac-signed true|false] [--write-signing-notes FILE] [--run-id ID] [--run-url URL]");
    }
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const metadata = opts.verifyOnly
    ? verifyStagedReleaseDraft({
        assetsDir: opts.assets,
        version: opts.version,
        commit: opts.commit,
        repository: opts.repo,
        sbomFilename: opts.sbom,
        windowsSigned: opts.expectWindowsSigned ?? (opts.windowsSigned ? true : undefined),
        macSigned: opts.expectMacSigned ?? (opts.macSigned === false ? false : undefined),
        channel: opts.channel ?? "official",
      })
    : assembleReleaseManifest({
        assetsDir: opts.assets,
        version: opts.version,
        commit: opts.commit,
        repository: opts.repo,
        sbomFilename: opts.sbom,
        windowsSigned: opts.windowsSigned === true,
        macSigned: opts.macSigned !== false,
        channel: opts.channel ?? "official",
        workflowRunId: opts["run-id"] ?? null,
        workflowRunUrl: opts["run-url"] ?? null,
      });
  if (opts["write-signing-notes"]) {
    writeFileSync(resolve(opts["write-signing-notes"]), `${formatSigningDisclosure(metadata)}\n`);
  }
  console.log(`${opts.verifyOnly ? "Verified existing draft" : "Verified"} ${metadata.assets.length} release assets (macOS: ${metadata.signing.macos}, Windows: ${metadata.signing.windows}, Linux: ${metadata.signing.linux}).`);
}
