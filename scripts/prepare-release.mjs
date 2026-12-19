// Owner-authorized CLI for preparing a release/vX.Y.Z version-bump branch and
// PR without enabling repository-wide GitHub Actions PR creation.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const RELEASE_PREP_FILES = [
  "package.json",
  "server/data-format-released.json",
  "scripts/testing/file-size-ratchet.test.ts",
  "scripts/testing/index-route-ratchet.test.ts",
  "src/locales/source-hashes.json",
];

export function parseSemver(value) {
  const match = String(value ?? "").trim().replace(/^v/, "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new Error(`Expected a stable X.Y.Z version, got: ${value || "(empty)"}`);
  }
  return match.slice(1).map(Number);
}

export function computeNextVersion(current, bump, customVersion = "") {
  const before = parseSemver(current);
  let after;
  if (bump === "patch") after = [before[0], before[1], before[2] + 1];
  else if (bump === "minor") after = [before[0], before[1] + 1, 0];
  else if (bump === "custom") after = parseSemver(customVersion);
  else throw new Error(`Unsupported bump mode: ${bump} (expected patch, minor, or custom)`);

  const notNewer =
    after[0] < before[0]
    || (after[0] === before[0] && after[1] < before[1])
    || (after[0] === before[0] && after[1] === before[1] && after[2] <= before[2]);
  if (notNewer) {
    throw new Error(`${after.join(".")} must be newer than ${current}`);
  }
  return after.join(".");
}

export function releasePrBody(version) {
  return [
    `Bumps KomaBot to \`${version}\`, records the released data-format baseline, tightens ratchets, and updates locale source hashes.`,
    "",
    "After CI passes and this PR is squash-merged into `main` by the owner, dispatch the **Release** workflow on the merge commit to assemble a verified draft release.",
  ].join("\n");
}

export function parsePrepareReleaseArgs(argv) {
  const options = {
    bump: "patch",
    version: "",
    base: "main",
    dryRun: false,
    push: false,
    openPr: false,
    printNext: false,
    current: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--push") options.push = true;
    else if (arg === "--open-pr") {
      options.openPr = true;
      options.push = true;
    } else if (arg === "--print-next") options.printNext = true;
    else if (arg === "--bump" && argv[i + 1]) options.bump = argv[++i];
    else if (arg === "--version" && argv[i + 1]) options.version = argv[++i];
    else if (arg === "--base" && argv[i + 1]) options.base = argv[++i];
    else if (arg === "--current" && argv[i + 1]) options.current = argv[++i];
    else {
      throw new Error(
        "Usage: node scripts/prepare-release.mjs [--bump patch|minor|custom] [--version X.Y.Z] [--base main] [--dry-run] [--push] [--open-pr] [--print-next]",
      );
    }
  }
  if (!["patch", "minor", "custom"].includes(options.bump)) {
    throw new Error(`Invalid --bump value: ${options.bump}`);
  }
  if (options.bump === "custom" && !options.version) {
    throw new Error("--bump custom requires --version X.Y.Z");
  }
  return options;
}

function run(cmd, args, { capture = false } = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
}

function commandSucceeds(cmd, args) {
  try {
    execFileSync(cmd, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function runPrepareRelease(opts) {
  const pkgPath = resolve("package.json");
  const pkgRaw = readFileSync(pkgPath, "utf8");
  const pkg = JSON.parse(pkgRaw);
  const current = opts.current || pkg.version;
  const next = computeNextVersion(current, opts.bump, opts.version);

  if (opts.printNext) {
    console.log(next);
    return { current, next, branch: `release/v${next}` };
  }

  const branch = `release/v${next}`;
  const tag = `v${next}`;

  if (opts.dryRun) {
    console.log(`Dry run: ${current} -> ${next}`);
    console.log(`Would create branch ${branch} from ${opts.base}, update package.json + release ratchets/hashes, and commit.`);
    console.log(`Files: ${RELEASE_PREP_FILES.join(", ")}`);
    return { current, next, branch, dryRun: true };
  }

  const dirty = run("git", ["status", "--porcelain"], { capture: true }).trim();
  if (dirty) {
    throw new Error("Working tree is not clean. Commit or stash local changes before preparing a release.");
  }
  if (commandSucceeds("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])) {
    throw new Error(`Local branch ${branch} already exists.`);
  }
  if (commandSucceeds("git", ["ls-remote", "--exit-code", "--heads", "origin", branch])) {
    throw new Error(`Remote branch ${branch} already exists — use its existing PR.`);
  }
  if (commandSucceeds("git", ["ls-remote", "--exit-code", "--tags", "origin", `refs/tags/${tag}`])) {
    throw new Error(`Tag ${tag} already exists on origin.`);
  }
  if (commandSucceeds("gh", ["release", "view", tag])) {
    throw new Error(`Release ${tag} already exists on GitHub.`);
  }

  run("git", ["switch", "-c", branch, opts.base]);
  const updatedPkg = pkgRaw.replace(
    /("version"\s*:\s*)"[^"]+"/,
    `$1"${next}"`,
  );
  if (JSON.parse(updatedPkg).version !== next) {
    throw new Error(`Failed to update version to ${next} in package.json`);
  }
  writeFileSync(pkgPath, updatedPkg);

  run(process.execPath, ["scripts/tighten-ratchets.mjs"]);
  run(process.execPath, ["scripts/record-data-format.mjs"]);
  run(process.execPath, ["scripts/generate-locale.mjs", "--record-hashes"]);
  run("git", ["diff", "--check"]);
  run("git", ["add", ...RELEASE_PREP_FILES]);
  run("git", ["commit", "-m", `chore(release): bump version to ${next}`]);

  const title = `chore(release): bump version to ${next}`;
  const body = releasePrBody(next);
  if (opts.push) {
    run("git", ["push", "--set-upstream", "origin", branch]);
  }
  if (opts.openPr) {
    run("gh", ["pr", "create", "--base", opts.base, "--head", branch, "--title", title, "--body", body]);
  } else {
    console.log("");
    console.log(`Prepared local release branch ${branch} (${current} -> ${next}).`);
    if (!opts.push) {
      console.log(`Next (owner-authorized):`);
      console.log(`  git push -u origin ${branch}`);
    }
    console.log(`  gh pr create --base ${opts.base} --head ${branch} --title "${title}" --body "${body.split("\n")[0]}"`);
  }
  return { current, next, branch, dryRun: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runPrepareRelease(parsePrepareReleaseArgs(process.argv.slice(2)));
}
