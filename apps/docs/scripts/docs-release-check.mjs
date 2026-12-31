import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { validateContent } from './validate-content.mjs';
import { validateExport } from './validate-export.mjs';

const docs = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const index = args.indexOf('--version');
const expectedVersion = index < 0 ? undefined : args[index + 1];
if (!expectedVersion || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(expectedVersion)) {
  console.error('Usage: node scripts/docs-release-check.mjs --version QUALIFIED_VERSION [--export]');
  process.exit(2);
}
const product = JSON.parse(await readFile(resolve(docs, '../../package.json'), 'utf8'));
const issues = [];
if (product.version !== expectedVersion) issues.push(`Product source version ${product.version} differs from selected version ${expectedVersion}.`);
const report = (file, message) => issues.push(`${file}: ${message}`);
const content = await validateContent(docs, { report, warn: (file, message) => console.error(`${file}: ${message}`) });
if (args.includes('--export') && !issues.length) await validateExport(docs, content, { report });
const drift = spawnSync(process.execPath, [resolve(docs, 'scripts/translation-drift.mjs'), '--json'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
if (drift.status === null || (drift.status !== 0 && drift.status !== 1)) issues.push(`Drift report failed: ${drift.stderr || drift.error?.message || drift.status}`);
let driftRows = [];
try { driftRows = JSON.parse(drift.stdout).results; } catch { issues.push('Drift report is not valid JSON.'); }
if (driftRows.length) issues.push(`${driftRows.length} page-level translation drift findings; run translation-drift.mjs --json for details.`);
console.log(JSON.stringify({ selectedVersion: expectedVersion, productSourceVersion: product.version, contentRoutes: content.publicRoutes.size,
  screenshots: content.captures.size, exportChecked: args.includes('--export') && issues.length === 0, driftCount: driftRows.length, issues }, null, 2));
if (issues.length) process.exitCode = 1;
