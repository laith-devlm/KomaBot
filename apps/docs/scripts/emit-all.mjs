import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = process.argv[2];
if (!source) {
  console.error('Usage: node scripts/emit-all.mjs MODULE');
  process.exit(1);
}
const { pages } = await import(pathToFileURL(source).href);
const counts = {};
for (const [id, byLocale] of Object.entries(pages)) {
  for (const [locale, text] of Object.entries(byLocale)) {
    const body = text.replaceAll(/\{\{page:([^}#]+)#([^}]+)\}\}/g, (_, page, hash) => `${route(locale, page)}#${hash}`)
      .replaceAll(/\{\{page:([^}]+)\}\}/g, (_, page) => route(locale, page));
    const file = join(process.cwd(), id === 'index' ? `content/docs/index.${locale}.mdx` : `content/docs/${id}.${locale}.mdx`);
    if (!process.argv.includes('--force')) {
      try { await access(file); counts.skipped = (counts.skipped ?? 0) + 1; continue; } catch { /* write the missing page */ }
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body.endsWith('\n') ? body : `${body}\n`);
    counts[locale] = (counts[locale] ?? 0) + 1;
  }
}
console.log(JSON.stringify(counts));

function route(locale, id) {
  const path = id === 'index' ? '' : `/${id.replace(/\/index$/, '')}`;
  return `/${locale}/docs${path}`;
}
