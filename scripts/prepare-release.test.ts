import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { computeNextVersion, parsePrepareReleaseArgs, parseSemver, releasePrBody } from "./prepare-release.mjs";

describe("prepare-release CLI", () => {
  it("computes patch, minor, and monotonic custom versions", () => {
    expect(parseSemver("v0.2.67")).toEqual([0, 2, 67]);
    expect(computeNextVersion("0.2.67", "patch")).toBe("0.2.68");
    expect(computeNextVersion("0.2.67", "minor")).toBe("0.3.0");
    expect(computeNextVersion("0.2.67", "custom", "1.0.0")).toBe("1.0.0");
    expect(() => computeNextVersion("0.2.67", "custom", "0.2.67")).toThrow(/must be newer/);
    expect(() => computeNextVersion("0.2.67", "custom", "0.2.66")).toThrow(/must be newer/);
    expect(() => computeNextVersion("0.2.67", "custom", "0.2.68-beta.1")).toThrow(/stable X\.Y\.Z/);
  });

  it("parses CLI arguments safely and keeps push/PR opt-in", () => {
    expect(parsePrepareReleaseArgs([])).toMatchObject({
      bump: "patch",
      base: "main",
      dryRun: false,
      push: false,
      openPr: false,
      printNext: false,
    });
    expect(parsePrepareReleaseArgs(["--bump", "minor", "--open-pr"])).toMatchObject({
      bump: "minor",
      push: true,
      openPr: true,
    });
    expect(() => parsePrepareReleaseArgs(["--bump", "custom"])).toThrow(/requires --version/);
    expect(() => parsePrepareReleaseArgs(["--bump", "major"])).toThrow(/Invalid --bump/);
    expect(releasePrBody("0.2.68")).toContain("0.2.68");
  });

  it("prints the next version via --print-next and supports --dry-run without mutating git", () => {
    const print = spawnSync(
      process.execPath,
      ["scripts/prepare-release.mjs", "--print-next", "--bump", "patch", "--current", "0.2.67"],
      { encoding: "utf8" },
    );
    expect(print.status, print.stderr).toBe(0);
    expect(print.stdout.trim()).toBe("0.2.68");

    const dry = spawnSync(
      process.execPath,
      ["scripts/prepare-release.mjs", "--dry-run", "--bump", "minor", "--current", "0.2.67"],
      { encoding: "utf8" },
    );
    expect(dry.status, dry.stderr).toBe(0);
    expect(dry.stdout).toContain("Dry run: 0.2.67 -> 0.3.0");
  });
});
