import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { resolveAgentBrowserReleaseAsset } from "../server/browser-engine-release.ts";
import { BROWSER_LICENSE_FILES, stageBrowserTarget, verifyAssetBytes } from "./prepare-browser.mjs";

const notice = (name) => readFileSync(new URL(`../third_party/browser/${name}`, import.meta.url));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

describe("Windows browser recipient notices", () => {
  it("keeps the pinned engine identity and rejects invalid bytes", () => {
    const asset = resolveAgentBrowserReleaseAsset("win32", "x64");
    expect(asset).toMatchObject({
      asset: "agent-browser-win32-x64-0.36.0-komabot.2.exe",
      bytes: 13773312,
      sha256: "2b44a60954d50da72a89a50e4d31da8e90987d72809b623ba3b25c325d0ce972",
      url: "https://github.com/laith-devlm/KomaBot/releases/download/browser-engine-v0.36.0-komabot.2/agent-browser-win32-x64-0.36.0-komabot.2.exe",
      version: "0.36.0-komabot.2",
    });
    const parsedUrl = new URL(asset.url);
    expect(parsedUrl.protocol).toBe("https:");
    expect(parsedUrl.origin).toBe("https://github.com");
    expect(parsedUrl.pathname).toBe(`/laith-devlm/KomaBot/releases/download/browser-engine-v${asset.version}/${asset.asset}`);
    const pinned = Buffer.alloc(asset.bytes, 1);
    expect(() => verifyAssetBytes(pinned, asset)).toThrow(/SHA-256/);
    expect(() => verifyAssetBytes(pinned.subarray(0, pinned.length - 1), asset)).toThrow(/size/);
  });

  it("ships the verified Geist, axe, ring, and recipient notices through the shared bundle", () => {
    expect(BROWSER_LICENSE_FILES).toEqual([
      "agent-browser-LICENSE.txt", "LICENSE-axe-core.txt", "LICENSE-axe-core-THIRD-PARTY.txt", "README.md",
      "OFL.txt",
      "LICENSE-ring.txt", "LICENSE-ring-BoringSSL.txt", "LICENSE-ring-other-bits.txt",
      "LICENSE-ring-once_cell-APACHE.txt", "LICENSE-ring-once_cell-MIT.txt", "LICENSE-ring-fiat.txt",
      "RUST-COMPONENTS.txt", "LICENSE-RUST-NONSTANDARD.txt", "LICENSE-option-ext.txt",
      "LICENSE-RUST-TOOLCHAIN-COPYRIGHT.txt", "LICENSE-RUST-TOOLCHAIN-MIT.txt", "LICENSE-RUST-TOOLCHAIN-APACHE.txt",
      "LICENSE-RUST-TOOLCHAIN-STDLIB.html",
      "LICENSE-GCC-GPL-3.txt", "LICENSE-GCC-RUNTIME-EXCEPTION.txt",
      "LICENSE-MINGW-W64-RUNTIME.txt", "LICENSE-WINPTHREADS.txt", "LICENSE-MINGW-W64-PSEUDO-RELOC.txt",
      "DASHBOARD-COMPONENTS.txt", "LICENSE-DASHBOARD-NONSTANDARD.txt",
      "RECIPIENT-NOTICES.txt",
    ]);
    const pinned = {
      "OFL.txt": [4387, "1781d2806a07d91c4edf4740b88449fab7d0eadad53f7c351b94cd4d4eb8c00f"],
      "LICENSE-ring.txt": [499, "b3d734001a94efff3579978d953391aa7115f877657d25eb54037a43875d078a"],
      "LICENSE-ring-BoringSSL.txt": [14870, "005fc765ddc5115da796cca915baa9557abae13ff35e0a47c47affc56f6c414d"],
      "LICENSE-ring-other-bits.txt": [731, "f025ccfb7dfb6bdfedc75ca0f67acc69e6fb4998143d834f7c2f38a29989680f"],
      "LICENSE-ring-once_cell-APACHE.txt": [10847, "a60eea817514531668d7e00765731449fe14d059d3249e0bc93b36de45f759f2"],
      "LICENSE-ring-once_cell-MIT.txt": [1022, "6ee2ed6c77710de911761acd5fc1ad1da00f476beb1a7ef27e78c2d1858deafc"],
      "LICENSE-ring-fiat.txt": [638, "9eacbcb81be660840c714a560a9d65ba07913db98dd4baf969f78dd499fdd60f"],
    };
    for (const [name, [bytes, digest]] of Object.entries(pinned)) {
      const file = notice(name);
      expect(file.length, name).toBe(bytes);
      expect(sha256(file), name).toBe(digest);
    }
    expect(notice("OFL.txt").toString("utf8")).toContain("Copyright 2024 The Geist Project Authors");
    expect(notice("LICENSE-ring-other-bits.txt").toString("utf8")).toContain("Copyright 2015-2025 Brian Smith.");
    const recipient = notice("RECIPIENT-NOTICES.txt").toString("utf8");
    expect(recipient).toContain("66a8aaa95a8b044a7fd74a5435873bf04ff65a1ca75567c921b7509742085a14");
    expect(recipient).toContain("https://github.com/dequelabs/axe-core/tree/5d002cca1f862a0699d9f1bb7b5a1ec334fa1b22");
    expect(recipient).toContain("https://github.com/vercel-labs/agent-browser/blob/eb05921bad874cd2a1b4fa5d1149f1ed26576cae/cli/src/native/a11y/axe.min.js");
    expect(recipient).toContain("option-ext 0.2.0 is MPL-2.0");
    expect(recipient).toContain("https://static.crates.io/crates/option-ext/option-ext-0.2.0.crate");
    expect(recipient).toContain("04744f49eae99ab78e0d5c0b603ab218f515ea8cfe5a456d7629ad883a3b6e7d");
    expect(recipient).toContain("73934a44f61e6b3878d1943064c141a5a820f5f7/third_party/hyphenation-patterns/");
    expect(recipient).toContain("73934a44f61e6b3878d1943064c141a5a820f5f7/third_party/rust/chromium_crates_io/vendor/");
    expect(recipient).toContain("https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/53fa34a23be9054d25ac2500dbdae9a0e570bb5c/");
    expect(recipient).toContain("not a complete corresponding-source or relink");
    expect(recipient).toContain("Unresolved — not cleared");
    expect(recipient).toContain("Chromium item remains open");
    expect(recipient).toContain(resolveAgentBrowserReleaseAsset("win32", "x64").url);
    const rust = notice("RUST-COMPONENTS.txt").toString("utf8");
    expect(rust).toContain("Unicode-3.0");
    expect(rust).toContain("GCC Runtime Library Exception 3.1");
    expect(rust).toContain("(C) 2024 Trifecta Tech Foundation");
    expect(notice("LICENSE-option-ext.txt").toString("utf8")).toContain("Mozilla Public License Version 2.0");
    expect(notice("LICENSE-MINGW-W64-PSEUDO-RELOC.txt").toString("utf8")).toContain("THIS SOFTWARE IS NOT COPYRIGHTED");
    const dashboard = notice("DASHBOARD-COMPONENTS.txt").toString("utf8");
    expect(dashboard).toContain("next 16.1.1");
    expect(dashboard).toContain("jotai 2.19.0");
    expect(dashboard).toContain("class: confirmed-sourcemap");
    expect(dashboard).toContain("Next 16.1.1 dist/compiled as possible coverage");
    expect(notice("LICENSE-DASHBOARD-NONSTANDARD.txt").toString("utf8")).toContain(
      "next 16.1.1 package/dist/compiled/@babel/runtime/LICENSE",
    );
    expect(dashboard).toContain("possible-css");
    expect(dashboard).toContain("dompurify 3.3.3 is (MPL-2.0 OR Apache-2.0)");
    expect(stageBrowserTarget.toString()).toContain("BROWSER_LICENSE_FILES");
    const builder = readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8");
    expect(builder).toMatch(/from: dist-native\/browser\/win32-x64\r?\n\s+to: browser-engine/);
  });
});

describe("same-repo Windows browser retrieval", () => {
  const load = (name) => parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8"));

  function downloads(workflow, excludeJobs = new Set()) {
    const found = [];
    for (const [jobName, job] of Object.entries(workflow.jobs)) {
      if (excludeJobs.has(jobName)) continue;
      for (const [index, step] of (job.steps ?? []).entries()) {
        if (typeof step.run === "string" && step.run.includes("gh release download")) found.push({ jobName, job, index, step });
      }
    }
    return found;
  }

  it.each(["ci.yml", "release.yml", "windows-defender-check.yml", "package-win.yml"])(
    "confines %s to a read-only same-repo download of the pinned executable",
    (name) => {
      const workflow = load(name);
      expect(workflow.permissions).toMatchObject({ contents: "read" });
      const steps = downloads(workflow, name === "release.yml" ? new Set(["publish"]) : new Set());
      expect(steps.length).toBeGreaterThan(0);
      const winAsset = resolveAgentBrowserReleaseAsset("win32", "x64");
      for (const { jobName, job, index, step } of steps) {
        expect(step.env?.GH_TOKEN, jobName).toBe("${{ github.token }}");
        expect(JSON.stringify(step.env), jobName).not.toMatch(/RELEASES_PAT|secrets\./);
        expect(step.run).toContain(`gh release download browser-engine-v${winAsset.version} --repo $env:GITHUB_REPOSITORY --pattern ${winAsset.asset}`);
        expect(step.run).toMatch(/--repo\s+\$env:GITHUB_REPOSITORY\b/);
        expect(step.run).not.toMatch(/https?:\/\//);
        expect(job.permissions ?? workflow.permissions, jobName).toMatchObject({ contents: "read" });
        if (job.permissions) expect(job.permissions.contents).toBe("read");
        const later = (job.steps ?? []).slice(index + 1);
        for (const follow of later) expect(follow.env?.GH_TOKEN, `${jobName} later`).toBeUndefined();
      }
    },
  );

  it("qualifies the Windows vendor candidate without circularly downloading a prior release asset", () => {
    const workflow = load("browser-vendor-windows.yml");
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(downloads(workflow)).toEqual([]);
    const smoke = workflow.jobs.smoke;
    const stage = smoke.steps.find((step) => String(step.run ?? "").includes("scripts/prepare-browser.mjs"));
    expect(stage.run).toContain("--target win32-x64 --candidate-engine");
    const smokeStep = smoke.steps.find((step) => String(step.run ?? "").includes("scripts/smoke-browser-bundle.mjs"));
    expect(smokeStep.run).toContain("--engine-candidate");
    expect(smokeStep.run).toContain("--results-out");
    expect(workflow.jobs.build.steps.some((step) => String(step.run ?? "").includes("gh release download"))).toBe(false);
  });
});
