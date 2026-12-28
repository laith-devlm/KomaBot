import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = process.argv[2];
if (!source) {
  console.error('Usage: node scripts/stage-translations.mjs MODULE');
  process.exit(1);
}
const root = join(process.cwd(), '.phase06-evidence/completion/translated-mdx');
const ledgerPath = join(process.cwd(), '.phase06-evidence/completion/ledger.json');
const { pages } = await import(pathToFileURL(source).href);
const counts = { written: 0, skipped: 0 };
for (const [id, byLocale] of Object.entries(pages)) {
  for (const [locale, text] of Object.entries(byLocale)) {
    const body = text.replaceAll(/\{\{page:([^}#]+)#([^}]+)\}\}/g, (_, page, hash) => `${route(locale, page)}#${hash}`)
      .replaceAll(/\{\{page:([^}]+)\}\}/g, (_, page) => route(locale, page));
    const name = id === 'index' ? `index.${locale}.mdx` : `${id}.${locale}.mdx`;
    const file = join(root, name);
    try {
      await access(file);
      counts.skipped += 1;
      continue;
    } catch { /* missing draft */ }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body.endsWith('\n') ? body : `${body}\n`);
    counts.written += 1;
  }
}
let ledger = { pages: {} };
try { ledger = JSON.parse(await readFile(ledgerPath, 'utf8')); } catch { /* first ledger */ }
for (const [id, byLocale] of Object.entries(pages)) {
  ledger.pages[id] ??= {};
  for (const locale of Object.keys(byLocale)) ledger.pages[id][locale] = 'draft';
}
ledger.updatedAt = new Date().toISOString();
ledger.draftFiles = counts;
await writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
console.log(JSON.stringify(counts));

function route(locale, id) {
  const path = id === 'index' ? '' : `/${id.replace(/\/index$/, '')}`;
  return `/${locale}/docs${path}`;
}
