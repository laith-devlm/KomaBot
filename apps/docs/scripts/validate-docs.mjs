import { fileURLToPath } from 'node:url';
import { validateContent } from './validate-content.mjs';
import { validateExport } from './validate-export.mjs';

const [mode] = process.argv.slice(2);
if (mode !== 'content' && mode !== 'export') {
  console.error('Usage: node scripts/validate-docs.mjs content|export');
  process.exit(1);
}

const errors = [];
const diagnostics = {
  report: (file, message) => errors.push(`${file}: ${message}`),
  warn: (file, message) => console.warn(`${file}: ${message}`),
};
const appDir = fileURLToPath(new URL('../', import.meta.url));
const content = await validateContent(appDir, diagnostics);
if (mode === 'export' && errors.length === 0) await validateExport(appDir, content, diagnostics);
for (const error of errors) console.error(error);
if (errors.length) process.exitCode = 1;
else console.log(`Docs ${mode}: ${content.publicRoutes.size} published routes, ${content.captures.size} verified screenshots.`);
