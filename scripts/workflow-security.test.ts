import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const WORKFLOWS_DIR = new URL("../.github/workflows/", import.meta.url);
const workflowFiles = readdirSync(WORKFLOWS_DIR)
  .filter((name) => /\.ya?ml$/.test(name))
  .sort();

type WorkflowStep = {
  uses?: string;
  with?: Record<string, unknown>;
  run?: string;
  env?: Record<string, string>;
};

type WorkflowJob = {
  permissions?: Record<string, string>;
  environment?: string | { name: string };
  steps?: WorkflowStep[];
  needs?: string | string[];
  if?: string;
};

type WorkflowDoc = {
  name?: string;
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs?: Record<string, WorkflowJob>;
};

const loadWorkflow = (file: string): { raw: string; doc: WorkflowDoc } => {
  const raw = readFileSync(new URL(file, WORKFLOWS_DIR), "utf8");
  return { raw, doc: parse(raw) as WorkflowDoc };
};

const GIT_PUSH_WORKFLOWS = new Set(["prepare-release.yml", "promote-stable.yml"]);

describe("GitHub Actions workflow hardening and integrity", () => {
  it("parses every workflow as valid YAML with explicit read-only or empty top-level permissions", () => {
    expect(workflowFiles.length).toBeGreaterThan(10);
    for (const file of workflowFiles) {
      const { doc } = loadWorkflow(file);
      expect(doc.name, file).toBeTruthy();
      expect(doc.on, file).toBeTruthy();
      expect(doc.jobs, file).toBeTruthy();
      expect(doc.permissions, `${file} missing top-level permissions`).toBeDefined();
      for (const [scope, level] of Object.entries(doc.permissions ?? {})) {
        expect(level, `${file} top-level permission ${scope}`).toBe("read");
      }
    }
  });

  it("removes privileged external-event triggers and contribution automation", () => {
    expect(existsSync(new URL("contributors.yml", WORKFLOWS_DIR))).toBe(false);
    for (const file of workflowFiles) {
      const { doc } = loadWorkflow(file);
      const triggers = Object.keys(doc.on ?? {});
      expect(triggers, file).not.toContain("pull_request_target");
      expect(triggers, file).not.toContain("issue_comment");
    }
  });

  it("pins every external action to a 40-char commit SHA and rejects the invalid pnpm/action-setup SHA", () => {
    for (const file of workflowFiles) {
      const { doc } = loadWorkflow(file);
      for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
        for (const step of job.steps ?? []) {
          if (!step.uses || step.uses.startsWith("./")) continue;
          expect(step.uses, `${file}:${jobName}`).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
          expect(step.uses, `${file}:${jobName} broken pnpm/action-setup SHA`).not.toContain(
            "ff378ebe6b225b0680b81c1ad4498ae0d1d3a5e3",
          );
        }
      }
    }
  });

  it("disables git credential persistence on every non-push checkout", () => {
    for (const file of workflowFiles) {
      if (GIT_PUSH_WORKFLOWS.has(file)) continue;
      const { doc } = loadWorkflow(file);
      for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
        for (const step of job.steps ?? []) {
          if (!step.uses?.startsWith("actions/checkout@")) continue;
          expect(step.with?.["persist-credentials"], `${file}:${jobName}`).toBe(false);
        }
      }
    }
  });

  it("bounds artifact retention to at most 14 days everywhere", () => {
    for (const file of workflowFiles) {
      const { doc } = loadWorkflow(file);
      for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
        for (const step of job.steps ?? []) {
          if (!step.uses?.startsWith("actions/upload-artifact@")) continue;
          const days = Number(step.with?.["retention-days"]);
          expect(Number.isInteger(days) && days >= 1 && days <= 14, `${file}:${jobName}`).toBe(true);
        }
      }
    }
  });

  it("enforces the canonical komabot container user in every workflow", () => {
    for (const file of workflowFiles) {
      const { raw } = loadWorkflow(file);
      const allowedUsers = new Set(["komabot", "komabot-tunnel"]);
      for (const match of raw.matchAll(/docker\s+(?:run|exec)\b[^\n]*?(?:--user|-u)\s+([^\s"'`)]+)/g)) {
        expect(allowedUsers.has(match[1]!), `${file}: ${match[0]}`).toBe(true);
      }
      for (const match of raw.matchAll(/id\s+-u?n?\)\s*"?\s*=\s*([^\s"'`);]+)/g)) {
        expect(allowedUsers.has(match[1]!), `${file}: ${match[0]}`).toBe(true);
      }
      for (const match of raw.matchAll(/id\s+-u\s+([^\s"'`)]+)/g)) {
        expect(allowedUsers.has(match[1]!), `${file}: ${match[0]}`).toBe(true);
      }
    }
  });

  it("separates draft assembly from environment-gated official publication, supports signed and unsigned official builds, and isolates secrets in release.yml", () => {
    const { doc, raw } = loadWorkflow("release.yml");
    const inputs = (doc.on?.workflow_dispatch as { inputs?: Record<string, { default?: unknown }> })?.inputs ?? {};
    expect(inputs).not.toHaveProperty("ship_without_ci");
    expect(inputs).not.toHaveProperty("allow_unsigned_windows");
    expect(inputs.publish?.default).toBe(false);
    expect(inputs.publish_existing_draft?.default).toBe(false);

    // Signing credentials are scoped exclusively to trusted signing jobs inside release-signing.
    const signingSecretRe = /secrets\.(MAC_CERT_|APPLE_API_|WIN_CERT_)/;
    for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
      const serialized = JSON.stringify(job);
      if (jobName === "mac" || jobName === "windows") {
        expect(job.environment, `release.yml:${jobName}`).toBe("release-signing");
        expect(serialized, `release.yml:${jobName}`).toMatch(signingSecretRe);
        expect(serialized, `release.yml:${jobName} must fail closed on partial credentials`).toContain("never downgrade silently");
      } else {
        expect(serialized, `release.yml:${jobName} must not read signing secrets`).not.toMatch(signingSecretRe);
      }
      if (jobName !== "publish") {
        expect(serialized, `release.yml:${jobName} must not read RELEASES_PAT`).not.toContain("secrets.RELEASES_PAT");
      }
    }

    // Draft-promotion mode skips rebuild jobs but still requires CI + cryptographic verification.
    for (const buildJob of ["mac", "windows", "linux", "assemble"]) {
      expect(doc.jobs?.[buildJob]?.if, `release.yml:${buildJob}`).toContain("!inputs.publish_existing_draft");
    }
    expect(doc.jobs?.ci?.if).toBeUndefined();
    expect(doc.jobs?.assemble?.permissions).toEqual({
      contents: "write",
      "id-token": "write",
      attestations: "write",
    });
    expect(doc.jobs?.publish?.environment).toBe("release");
    expect(doc.jobs?.publish?.needs).toEqual(["prepare", "ci", "mac", "windows", "assemble"]);
    expect(doc.jobs?.publish?.if).toContain("needs.ci.result == 'success'");
    expect(doc.jobs?.publish?.if).toContain("inputs.publish_existing_draft");
    expect(doc.jobs?.publish?.if).toContain("inputs.publish");
    expect(raw).toContain("--verify-only");
    expect(raw).toContain("--write-signing-notes");
    expect(raw).toContain("--channel official");
    expect(raw).toContain("actions/attest-build-provenance@");
    expect(raw).toContain("actions/attest-sbom@");
    expect(raw).toContain("scripts/generate-release-sbom.mjs");
    expect(raw).toContain("scripts/assemble-release-manifest.mjs");
  });

  it("removes Actions PR creation from prepare-release.yml so repo-wide Actions PR creation stays disabled", () => {
    const { doc, raw } = loadWorkflow("prepare-release.yml");
    expect(doc.permissions).toEqual({ contents: "read" });
    expect(doc.jobs?.prepare?.permissions).toEqual({ actions: "write", contents: "write" });
    expect(raw).not.toContain("pull-requests: write");
    expect(raw).not.toMatch(/\bgh pr create\b.*--body/);
    expect(raw).toContain("scripts/prepare-release.mjs");
  });

  it("keeps candidate packaging workflows strictly read-only and non-publishing", () => {
    for (const file of ["package-win.yml", "package-linux.yml", "browser-vendor-windows.yml"]) {
      const { doc, raw } = loadWorkflow(file);
      expect(doc.permissions, file).toEqual({ contents: "read" });
      for (const [jobName, job] of Object.entries(doc.jobs ?? {})) {
        expect(job.permissions, `${file}:${jobName}`).toBeUndefined();
      }
      expect(raw, file).not.toContain("gh release create");
      expect(raw, file).not.toContain("gh release edit");
    }
  });

  it("configures grouped weekly Dependabot updates, CodeQL/dependency-review, and contribution templates", () => {
    const dependabot = parse(readFileSync(new URL("../.github/dependabot.yml", import.meta.url), "utf8")) as {
      version: number;
      updates: Array<{ "package-ecosystem": string; directory: string; groups?: Record<string, unknown> }>;
    };
    expect(dependabot.version).toBe(2);
    expect(dependabot.updates.map((u) => `${u["package-ecosystem"]}:${u.directory}`)).toEqual([
      "github-actions:/",
      "npm:/",
      "npm:/relay",
      "docker:/",
    ]);
    for (const entry of dependabot.updates) {
      expect(Object.keys(entry.groups ?? {}).length, `${entry["package-ecosystem"]}:${entry.directory}`).toBeGreaterThan(0);
    }
    expect(existsSync(new URL("security.yml", WORKFLOWS_DIR))).toBe(true);
    const { raw } = loadWorkflow("security.yml");
    expect(raw).toContain("github/codeql-action/init@");
    expect(raw).toContain("actions/dependency-review-action@");

    const issueConfig = readFileSync(new URL("../.github/ISSUE_TEMPLATE/config.yml", import.meta.url), "utf8");
    expect(issueConfig).toContain("SECURITY.md");
    expect(issueConfig).toContain("komabot.dev@gmail.com");
    expect(issueConfig).toContain("/discussions");

    const prTemplate = readFileSync(new URL("../.github/pull_request_template.md", import.meta.url), "utf8");
    expect(prTemplate).toContain("Contributions outside enterprise/ are licensed under Apache 2.0 and do not");
    expect(prTemplate).toContain("enterprise/");
    expect(prTemplate).toContain("CLA.md");
    expect(prTemplate).not.toMatch(/-\s+\[\s*\]\s*External contributor:.*CLA/i);

    const contributing = readFileSync(new URL("../CONTRIBUTING.md", import.meta.url), "utf8");
    expect(contributing).toContain("No CLA or DCO sign-off is required");
    expect(contributing).toContain("Changes under `enterprise/`");
    expect(contributing).toContain("komabot.dev@gmail.com");

    const cla = readFileSync(new URL("../CLA.md", import.meta.url), "utf8");
    expect(cla).toContain("covers contributions to the `enterprise/` directory");
    expect(cla).toContain("Contributions anywhere else do not require");
  });
});
