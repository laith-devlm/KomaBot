import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { assembleReleaseManifest, formatSigningDisclosure, stableCopyPairs, verifyStagedReleaseDraft } from "./assemble-release-manifest.mjs";
import { buildReleaseSbom } from "./generate-release-sbom.mjs";
import { parsePrepareBrowserArgs, verifyBrowserBundle } from "./prepare-browser.mjs";
import { browserBundleSpec } from "../server/browser-bundle-release.ts";

const tempDirs: string[] = [];
const makeTempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "komabot-release-integrity-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sha512Base64 = (buf: Buffer) => createHash("sha512").update(buf).digest("base64");
const sha256Hex = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

function writeBlockmap(filePath: string, size: number) {
  const map = { version: "2", files: [{ name: "file", offset: 0, checksums: ["abc"], sizes: [size] }] };
  writeFileSync(`${filePath}.blockmap`, gzipSync(Buffer.from(JSON.stringify(map))));
}

function buildFixtureRelease(dir: string, version: string) {
  const payloads: Record<string, Buffer> = {
    [`KomaBot-${version}-arm64.dmg`]: Buffer.from("mac-arm64-dmg-bytes"),
    [`KomaBot-${version}-x64.dmg`]: Buffer.from("mac-x64-dmg-bytes"),
    [`KomaBot-${version}-arm64.zip`]: Buffer.from("mac-arm64-zip-bytes"),
    [`KomaBot-${version}-x64.zip`]: Buffer.from("mac-x64-zip-bytes"),
    [`KomaBot-${version}-setup.exe`]: Buffer.from("win-x64-setup-exe-bytes"),
    [`KomaBot-${version}-amd64.deb`]: Buffer.from("linux-amd64-deb-bytes"),
    [`KomaBot-${version}-x86_64.AppImage`]: Buffer.from("linux-x86_64-appimage-bytes"),
  };

  for (const [name, content] of Object.entries(payloads)) {
    const filePath = join(dir, name);
    writeFileSync(filePath, content);
    if (name.endsWith(".dmg") || name.endsWith(".zip") || name.endsWith(".exe")) {
      writeBlockmap(filePath, content.length);
    }
  }

  for (const [versioned, stable] of stableCopyPairs(version)) {
    writeFileSync(join(dir, stable), payloads[versioned]!);
  }

  const ubuntuSums = [
    `${sha256Hex(payloads[`KomaBot-${version}-amd64.deb`]!)}  KomaBot-${version}-amd64.deb`,
    `${sha256Hex(payloads[`KomaBot-${version}-x86_64.AppImage`]!)}  KomaBot-${version}-x86_64.AppImage`,
  ].join("\n");
  writeFileSync(join(dir, "SHA256SUMS-ubuntu-x64.txt"), `${ubuntuSums}\n`);

  const feedEntry = (name: string) => ({
    url: name,
    sha512: sha512Base64(payloads[name]!),
    size: payloads[name]!.length,
  });

  writeFileSync(
    join(dir, "latest-mac.yml"),
    stringify({
      version,
      files: [
        feedEntry(`KomaBot-${version}-x64.zip`),
        feedEntry(`KomaBot-${version}-arm64.zip`),
        feedEntry(`KomaBot-${version}-x64.dmg`),
        feedEntry(`KomaBot-${version}-arm64.dmg`),
      ],
      path: `KomaBot-${version}-x64.zip`,
      sha512: sha512Base64(payloads[`KomaBot-${version}-x64.zip`]!),
      releaseDate: "2026-12-15T00:00:00.000Z",
    }),
  );

  writeFileSync(
    join(dir, "latest.yml"),
    stringify({
      version,
      files: [feedEntry(`KomaBot-${version}-setup.exe`)],
      path: `KomaBot-${version}-setup.exe`,
      sha512: sha512Base64(payloads[`KomaBot-${version}-setup.exe`]!),
      releaseDate: "2026-12-15T00:00:00.000Z",
    }),
  );

  writeFileSync(
    join(dir, "latest-linux.yml"),
    stringify({
      version,
      files: [
        feedEntry(`KomaBot-${version}-x86_64.AppImage`),
        feedEntry(`KomaBot-${version}-amd64.deb`),
      ],
      path: `KomaBot-${version}-x86_64.AppImage`,
      sha512: sha512Base64(payloads[`KomaBot-${version}-x86_64.AppImage`]!),
      releaseDate: "2026-12-15T00:00:00.000Z",
    }),
  );

  const sbom = buildReleaseSbom({ commit: "a".repeat(40), versionOverride: version });
  writeFileSync(join(dir, `KomaBot-${version}-sbom.cdx.json`), `${JSON.stringify(sbom, null, 2)}\n`);
}

describe("CycloneDX release SBOM generation", () => {
  it("generates a deterministic CycloneDX 1.5 SBOM covering npm lockfile and native/browser components", () => {
    const first = buildReleaseSbom({ commit: "a".repeat(40), repository: "laith-devlm/KomaBot", versionOverride: "1.2.3" });
    const second = buildReleaseSbom({ commit: "a".repeat(40), repository: "laith-devlm/KomaBot", versionOverride: "1.2.3" });
    expect(first).toEqual(second);
    expect(first.bomFormat).toBe("CycloneDX");
    expect(first.specVersion).toBe("1.5");
    expect(first.metadata.component.version).toBe("1.2.3");

    const refs = first.components.map((c) => c["bom-ref"]);
    expect(new Set(refs).size).toBe(refs.length);
    expect(refs.some((ref) => ref.startsWith("pkg:npm/"))).toBe(true);
    expect(refs.some((ref) => ref.startsWith("pkg:generic/agent-browser-win32-x64@"))).toBe(true);
    expect(refs.some((ref) => ref.startsWith("pkg:generic/chrome-headless-shell-win32-x64@"))).toBe(true);
    expect(refs.some((ref) => ref.startsWith("pkg:generic/cloudflared-win32-x64@"))).toBe(true);
    expect(refs.some((ref) => ref.startsWith("pkg:generic/cua-driver-linux-x64@"))).toBe(true);
    expect(first.metadata.component.properties.some((p) => p.name === "komabot:coverage-limitations")).toBe(true);
  });
});

describe("Release manifest, updater feed, blockmap, and checksum assembly", () => {
  it("verifies a complete release fixture and emits SHA256SUMS.txt and release-metadata.json", () => {
    const dir = makeTempDir();
    buildFixtureRelease(dir, "1.2.3");
    const metadata = assembleReleaseManifest({
      assetsDir: dir,
      version: "1.2.3",
      commit: "b".repeat(40),
      windowsSigned: true,
      channel: "official",
    });
    expect(metadata.version).toBe("1.2.3");
    expect(metadata.signing.windows).toBe("authenticode-signed-timestamped");
    expect(metadata.assets.length).toBe(22);

    const sums = readFileSync(join(dir, "SHA256SUMS.txt"), "utf8").trim().split("\n");
    expect(sums.length).toBe(22);
    expect(sums.some((line) => line.endsWith("  KomaBot-1.2.3-sbom.cdx.json"))).toBe(true);
    expect(sums.some((line) => line.endsWith("  latest.yml"))).toBe(true);
  });

  it("fails closed when a final installer diverges from its updater feed, blockmap, or stable copy", () => {
    const dir = makeTempDir();
    buildFixtureRelease(dir, "1.2.3");
    writeFileSync(join(dir, "KomaBot-1.2.3-setup.exe"), Buffer.from("tampered-post-sign-bytes"));
    expect(() =>
      assembleReleaseManifest({ assetsDir: dir, version: "1.2.3", commit: "b".repeat(40) }),
    ).toThrow(/differs|mismatch|Blockmap/);

    const dir2 = makeTempDir();
    buildFixtureRelease(dir2, "1.2.3");
    writeBlockmap(join(dir2, "KomaBot-1.2.3-arm64.dmg"), 999);
    expect(() =>
      assembleReleaseManifest({ assetsDir: dir2, version: "1.2.3", commit: "b".repeat(40) }),
    ).toThrow(/Blockmap size/);
  });

  it("verifies signed and unsigned official drafts for promotion without rebuilding and rejects candidate, mismatched, or tampered drafts", () => {
    const signedDir = makeTempDir();
    buildFixtureRelease(signedDir, "1.2.3");
    const signedMeta = assembleReleaseManifest({
      assetsDir: signedDir,
      version: "1.2.3",
      commit: "b".repeat(40),
      macSigned: true,
      windowsSigned: true,
      channel: "official",
    });
    expect(formatSigningDisclosure(signedMeta)).toContain("Developer ID signed, Apple notarized, and stapled");
    expect(formatSigningDisclosure(signedMeta)).toContain("Authenticode signed with an RFC 3161 timestamp");
    const verifiedSigned = verifyStagedReleaseDraft({
      assetsDir: signedDir,
      version: "1.2.3",
      commit: "b".repeat(40),
      channel: "official",
    });
    expect(verifiedSigned.commit).toBe("b".repeat(40));

    // Unsigned official release is valid when accurately disclosed as unsigned under channel=official.
    const unsignedDir = makeTempDir();
    buildFixtureRelease(unsignedDir, "1.2.3");
    const unsignedMeta = assembleReleaseManifest({
      assetsDir: unsignedDir,
      version: "1.2.3",
      commit: "b".repeat(40),
      macSigned: false,
      windowsSigned: false,
      channel: "official",
    });
    expect(unsignedMeta.channel).toBe("official");
    expect(unsignedMeta.signing.macos).toBe("unsigned");
    expect(unsignedMeta.signing.windows).toBe("unsigned");
    const unsignedNotes = formatSigningDisclosure(unsignedMeta);
    expect(unsignedNotes).toContain("Unsigned official build");
    expect(unsignedNotes).toContain("Gatekeeper");
    expect(unsignedNotes).toContain("SmartScreen");
    expect(
      verifyStagedReleaseDraft({
        assetsDir: unsignedDir,
        version: "1.2.3",
        commit: "b".repeat(40),
        channel: "official",
      }),
    ).toMatchObject({
      channel: "official",
      signing: { macos: "unsigned", windows: "unsigned" },
    });

    // Explicit signed expectation must refuse an unsigned official draft (no silent downgrade).
    expect(() =>
      verifyStagedReleaseDraft({
        assetsDir: unsignedDir,
        version: "1.2.3",
        commit: "b".repeat(40),
        windowsSigned: true,
        channel: "official",
      }),
    ).toThrow(/Windows signing/);
    expect(() =>
      verifyStagedReleaseDraft({
        assetsDir: unsignedDir,
        version: "1.2.3",
        commit: "b".repeat(40),
        macSigned: true,
        channel: "official",
      }),
    ).toThrow(/macOS signing/);

    // Commit mismatch must fail closed.
    expect(() =>
      verifyStagedReleaseDraft({
        assetsDir: signedDir,
        version: "1.2.3",
        commit: "c".repeat(40),
        channel: "official",
      }),
    ).toThrow(/commit/);

    // Non-official channel (candidate/preview/beta) must never satisfy official promotion.
    const candidateDir = makeTempDir();
    buildFixtureRelease(candidateDir, "1.2.3");
    assembleReleaseManifest({
      assetsDir: candidateDir,
      version: "1.2.3",
      commit: "b".repeat(40),
      windowsSigned: false,
      channel: "candidate",
    });
    expect(() =>
      verifyStagedReleaseDraft({
        assetsDir: candidateDir,
        version: "1.2.3",
        commit: "b".repeat(40),
        channel: "official",
      }),
    ).toThrow(/channel/);

    // Post-staging tampering must fail closed.
    writeFileSync(join(signedDir, "KomaBot-1.2.3-setup.exe"), Buffer.from("tampered-draft-bytes"));
    expect(() =>
      verifyStagedReleaseDraft({
        assetsDir: signedDir,
        version: "1.2.3",
        commit: "b".repeat(40),
        channel: "official",
      }),
    ).toThrow(/differs|mismatch|Blockmap/);
  });
});

describe("Candidate browser bundle separation", () => {
  it("restricts --candidate-engine to win32-x64 and keeps verifyBrowserBundle failing closed on candidate manifests", () => {
    const fakeCandidate = join(tmpdir(), "agent-browser-win32-x64-0.36.0-komabot.2.exe");
    expect(
      parsePrepareBrowserArgs(["--target", "win32-x64", "--candidate-engine", fakeCandidate], { platform: "win32", arch: "x64" }),
    ).toMatchObject({ target: "win32-x64", candidateEngine: fakeCandidate });
    expect(() =>
      parsePrepareBrowserArgs(["--target", "linux-x64", "--candidate-engine", fakeCandidate], { platform: "linux", arch: "x64" }),
    ).toThrow(/win32-x64/);

    const dir = makeTempDir();
    const spec = browserBundleSpec("win32-x64");
    writeFileSync(
      join(dir, "manifest.json"),
      JSON.stringify({ ...spec, candidate: true, files: [] }),
    );
    expect(() => verifyBrowserBundle(dir, "win32-x64")).toThrow(/pinned release/);
  });
});
