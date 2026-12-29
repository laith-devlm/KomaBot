import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const locale = process.argv[2];
const source = process.argv[3];
if (!locale || !source) {
  console.error('Usage: node scripts/emit-translated.mjs LOCALE MODULE');
  process.exit(1);
}
const mod = await import(pathToFileURL(source).href);
const pages = mod.pages;
let count = 0;
for (const [id, text] of Object.entries(pages)) {
  const body = text.replaceAll(/\{\{page:([^}#]+)#([^}]+)\}\}/g, (_, page, hash) => `${route(locale, page)}#${hash}`)
    .replaceAll(/\{\{page:([^}]+)\}\}/g, (_, page) => route(locale, page));
  const file = id === 'index' ? `content/docs/index.${locale}.mdx` : `content/docs/${id}.${locale}.mdx`;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(join(process.cwd(), file), body.endsWith('\n') ? body : `${body}\n`);
  count += 1;
}
console.log(JSON.stringify({ locale, count }));

function route(locale, id) {
  const path = id === 'index' ? '' : `/${id.replace(/\/index$/, '')}`;
  return `/${locale}/docs${path}`;
}
