import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WINDOWS_VENDOR_ARTWORK, WINDOWS_VENDOR_ASSET, WINDOWS_VENDOR_OPEN_PACKAGES, WINDOWS_VENDOR_PATCH_SHA256, WINDOWS_VENDOR_PNPM, WINDOWS_VENDOR_REVISION_PATCH_SHA256, WINDOWS_VENDOR_RUST, WINDOWS_VENDOR_SOURCE, WINDOWS_VENDOR_TARGET, WINDOWS_VENDOR_VERSION, WINDOWS_VENDOR_WITHHELD_ARTWORK, packageKeys, parseVendorBuildArgs, verifyVendorArtworkBytes, verifyVendorCandidate, verifyVendorPatch, verifyVendorRevisionPatch } from "./build-windows-browser-vendor.mjs";
import { verifyAssetBytes } from "./prepare-browser.mjs";

describe("reviewed Windows browser dependency build", () => {
  it("pins the released base, toolchain, vendor revision and exact patch bytes", () => {
    expect(WINDOWS_VENDOR_SOURCE.version).toBe("0.36.0");
    expect(WINDOWS_VENDOR_SOURCE.commit).toBe("eb05921bad874cd2a1b4fa5d1149f1ed26576cae");
    expect(WINDOWS_VENDOR_SOURCE.url).toContain(WINDOWS_VENDOR_SOURCE.commit);
    expect(WINDOWS_VENDOR_TARGET).toBe("x86_64-pc-windows-gnu");
    expect(WINDOWS_VENDOR_VERSION).toBe("0.36.0-komabot.2");
    expect(WINDOWS_VENDOR_ASSET).toBe("agent-browser-win32-x64-0.36.0-komabot.2.exe");
    expect(WINDOWS_VENDOR_RUST).toBe("1.97.1");
    expect(WINDOWS_VENDOR_PNPM).toBe("11.1.3");
    expect(WINDOWS_VENDOR_PATCH_SHA256).toMatch(/^[0-9a-f]{64}$/);
    const patch = readFileSync(new URL("../third_party/browser/agent-browser-windows-stdio.patch", import.meta.url));
    expect(() => verifyVendorPatch(patch)).not.toThrow();
    expect(() => verifyVendorPatch(Buffer.concat([patch, Buffer.from("\n")]))).toThrow(/SHA-256/);
    const changed = [...patch.toString().matchAll(/^diff --git a\/(\S+) /gm)].map((match) => match[1]);
    expect(changed).toEqual(["cli/Cargo.lock", "cli/Cargo.toml", "cli/src/connection.rs", "cli/src/main.rs", "cli/src/native/cdp/chrome.rs"]);
    expect(patch.toString()).toContain("SetHandleInformation(handle as isize, HANDLE_FLAG_INHERIT, 0)");
    expect(patch.toString()).toContain('version = "0.36.0-komabot.1"');
    expect(patch.toString()).toContain("KOMABOT_CHROME_CONSOLE_PROBE");
    expect(patch.toString()).not.toContain("run_command_returns_partial_output");
    const revision = readFileSync(new URL("../third_party/browser/agent-browser-windows-revision.patch", import.meta.url));
    expect(() => verifyVendorRevisionPatch(revision)).not.toThrow();
    expect(() => verifyVendorRevisionPatch(Buffer.concat([revision, Buffer.from("\n")]))).toThrow(/SHA-256/);
    expect(revision.toString()).toContain('-version = "0.36.0-komabot.1"');
    expect(revision.toString()).toContain('+version = "0.36.0-komabot.2"');
    expect(revision.toString()).not.toContain("<svg");
    expect(revision.toString()).not.toContain("packages/dashboard");
    expect(WINDOWS_VENDOR_ARTWORK.map((item) => item.path)).toEqual([
      "packages/dashboard/public/lightpanda.svg",
      "packages/dashboard/public/providers/agentcore.svg",
      "packages/dashboard/public/providers/browser-use.svg",
      "packages/dashboard/public/providers/browserbase.svg",
      "packages/dashboard/public/providers/browserless.svg",
      "packages/dashboard/public/providers/kernel.svg",
    ]);
    for (const spec of WINDOWS_VENDOR_ARTWORK) {
      const mark = readFileSync(new URL(`../third_party/browser/provider-marks/${spec.file}`, import.meta.url));
      expect(() => verifyVendorArtworkBytes(mark, spec)).not.toThrow();
      expect(WINDOWS_VENDOR_WITHHELD_ARTWORK.some((item) => item.sha256 === spec.sha256)).toBe(false);
      expect(mark.toString("utf8")).toContain(`id="komabot-original-${spec.file.replace(/\.svg$/, "")}"`);
    }
    expect(() => verifyVendorArtworkBytes(readFileSync(new URL("../third_party/browser/provider-marks/lightpanda.svg", import.meta.url)))).toThrow();
  });

  it("refuses unreviewed source archive bytes", () => {
    expect(() => verifyAssetBytes(Buffer.from("unreviewed source"), WINDOWS_VENDOR_SOURCE)).toThrow(/SHA-256/);
  });

  it("rejects changed candidate bytes or provenance instead of weakening normal release pins", () => {
    const bytes = Buffer.from("synthetic candidate, never executed");
    const provenance = {
      version: WINDOWS_VENDOR_VERSION, target: WINDOWS_VENDOR_TARGET,
      source: WINDOWS_VENDOR_SOURCE,
      patch: { sha256: WINDOWS_VENDOR_PATCH_SHA256 },
      revision: { sha256: WINDOWS_VENDOR_REVISION_PATCH_SHA256 },
      artwork: { assets: WINDOWS_VENDOR_ARTWORK.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })) },
      executable: { asset: WINDOWS_VENDOR_ASSET, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
    };
    expect(() => verifyVendorCandidate(provenance, bytes)).not.toThrow();
    expect(() => verifyVendorCandidate(provenance, Buffer.from("wrong"))).toThrow();
    expect(() => verifyVendorCandidate({ ...provenance, version: "0.36.0" }, bytes)).toThrow();
    expect(() => verifyVendorCandidate({ ...provenance, source: { ...WINDOWS_VENDOR_SOURCE, commit: "unreviewed" } }, bytes)).toThrow();
    expect(() => verifyVendorCandidate({ ...provenance, patch: { sha256: "0".repeat(64) } }, bytes)).toThrow();
    expect(() => verifyVendorCandidate({ ...provenance, executable: { ...provenance.executable, sha256: "0".repeat(64) } }, bytes)).toThrow();
  });

  it("requires an explicit absolute output without accepting extra options", () => {
    const output = join(tmpdir(), "komabot-vendor-output");
    expect(parseVendorBuildArgs(["--output", output])).toBe(output);
    for (const args of [[], ["--output", "relative"], ["--output", output, "--skip-verify"], ["--source", output]]) {
      expect(() => parseVendorBuildArgs(args)).toThrow(/Usage/);
    }
  });

  it("reads nested Turbopack source-map sections without widening the four package notices", () => {
    const encoded = (folder, name, file = "index.js") => {
      const encodedName = name.split("/").map((part) => encodeURIComponent(part)).join("/");
      return `../../../../../node_modules/.pnpm/${encodeURIComponent(folder)}/node_modules/${encodedName}/${file}`;
    };
    const positive = {
      version: 3,
      sources: [
        "client-only storage",
        "turbopack:///[project]/node_modules/.pnpm/strict-event-emitter@0.5.1/node_modules/strict-event-emitter/index.js",
      ],
      sections: [{
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: [
            encoded("client-only@0.0.1", "client-only"),
            encoded("@open-draft+deferred-promise@2.2.0_@types+react@19.2.14", "@open-draft/deferred-promise", "dist/index.mjs"),
          ],
          sections: [{
            offset: { line: 4, column: 0 },
            map: {
              version: 3,
              sources: [
                `turbopack:///[project]/node_modules/.pnpm/${encodeURIComponent("is-node-process@1.2.0")}/node_modules/is-node-process/index.js`,
                "turbopack:///[project]/node_modules/.pnpm/jotai@2.19.0/node_modules/jotai/index.js",
              ],
            },
          }],
        },
      }],
    };
    const negative = {
      version: 3,
      sources: [
        "client-only storage",
        "client-only@0.0.1/index.js",
        "client-only%",
        "This module cannot be imported from a Server Component",
        "turbopack:///[project]/node_modules/.pnpm/next@16.1.1_@babel+core@7.29.0_react-dom@19.2.3_react@19.2.3__react@19.2.3/node_modules/next/dist/compiled/client-only/index.js",
      ],
      sections: [{
        map: {
          sources: [
            encoded("client-only@9.9.9", "client-only"),
            "deferred-promise is not a module path",
          ],
          sections: [{
            map: {
              sources: [
                encoded("not-client-only@1.0.0_@types+client-only@0.0.1", "not-client-only"),
              ],
            },
          }],
        },
      }],
    };
    const directory = mkdtempSync(join(tmpdir(), "komabot-vendor-maps-"));
    try {
      writeFileSync(join(directory, "positive.map"), JSON.stringify(positive));
      writeFileSync(join(directory, "negative.map"), JSON.stringify(negative));
      const noticed = (name) => WINDOWS_VENDOR_OPEN_PACKAGES.filter((spec) => packageKeys(join(directory, name)).includes(spec));
      const positiveKeys = packageKeys(join(directory, "positive.map"));
      const negativeKeys = packageKeys(join(directory, "negative.map"));
      expect(WINDOWS_VENDOR_OPEN_PACKAGES).toEqual([
        "client-only@0.0.1",
        "@open-draft/deferred-promise@2.2.0",
        "is-node-process@1.2.0",
        "strict-event-emitter@0.5.1",
      ]);
      expect(noticed("positive.map")).toEqual(WINDOWS_VENDOR_OPEN_PACKAGES);
      expect(positiveKeys).toContain("jotai@2.19.0");
      expect(positiveKeys).not.toContain("@open-draft/deferred-promise@19.2.14");
      expect(noticed("negative.map")).toEqual([]);
      expect(negativeKeys).toEqual(expect.arrayContaining(["next@16.1.1", "client-only@9.9.9", "not-client-only@1.0.0"]));
      expect(negativeKeys).not.toContain("client-only@0.0.1");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
