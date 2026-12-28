import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const docsDir = fileURLToPath(new URL('../', import.meta.url));
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const inputs = [
  'apps/docs', 'public/app-icon.svg', 'package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml',
  '.npmrc', '.node-version', '.nvmrc', '.gitmodules', '.gitattributes', '.github/workflows/docs.yml',
  'scripts/install-git-hooks.mjs', 'patches', 'vercel.json',
];

function git(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8' });
}

export function docsBuildDecision({ cwd = docsDir, env = process.env } = {}) {
  if (env.DOCS_FORCE_BUILD === '1') return 'build (explicitly requested)';
  const previous = env.VERCEL_GIT_PREVIOUS_SHA;
  if (!sha.test(previous ?? '')) return 'build (previous deployment commit unavailable)';

  const root = git(cwd, ['rev-parse', '--show-toplevel']);
  if (root.status !== 0) return 'build (Git repository unavailable)';
  const repo = root.stdout.trim();
  const head = git(repo, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (head.status !== 0) return 'build (checkout commit unavailable)';
  const current = head.stdout.trim();
  if (env.VERCEL_GIT_COMMIT_SHA && env.VERCEL_GIT_COMMIT_SHA.toLowerCase() !== current) {
    return 'build (deployment commit does not match checkout)';
  }
  if (git(repo, ['merge-base', '--is-ancestor', previous, current]).status !== 0) {
    return 'build (previous deployment ancestry unavailable)';
  }

  const diff = git(repo, ['diff', '--quiet', '--no-ext-diff', '--no-textconv', '--no-renames', previous, current, '--', ...inputs]);
  if (diff.status === 0) return 'skip (docs inputs unchanged since previous deployment)';
  if (diff.status === 1) return 'build (docs inputs changed)';
  return 'build (Git comparison unavailable)';
}

if (import.meta.main) {
  const decision = docsBuildDecision();
  console.log(`KomaBot docs: ${decision}`);
  // Vercel's Ignored Build Step uses status 0 to skip and status 1 to continue.
  process.exitCode = decision.startsWith('skip') ? 0 : 1;
}
