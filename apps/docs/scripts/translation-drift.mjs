import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { files } from './docs-paths.mjs';
import { contentIdentity, permitsPublication } from '../lib/publication.mjs';
import { publishedLocales } from '../lib/locales.mjs';
import { parsePage } from './validate-content.mjs';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const value = (flag) => { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; };
const valueFlags = new Set(['--root', '--locale', '--page', '--old-source']);
const seen = new Set();
for (let i = 0; i < args.length; i++) {
  const flag = args[i];
  if ((!valueFlags.has(flag) && flag !== '--json') || seen.has(flag) || (valueFlags.has(flag) && (!args[i + 1] || args[i + 1].startsWith('--')))) {
    console.error(`Invalid argument: ${flag}`); process.exit(2);
  }
  seen.add(flag);
  if (valueFlags.has(flag)) i++;
}
const root = value('--root') ? resolve(value('--root')) : defaultRoot;
const selectedLocale = value('--locale');
const selectedPage = value('--page');
if ((selectedLocale && (!publishedLocales.includes(selectedLocale) || selectedLocale === 'en')) || (args.includes('--locale') && !selectedLocale) || (args.includes('--page') && !selectedPage)) {
  console.error('Usage: node scripts/translation-drift.mjs [--locale LOCALE] [--page ID] [--json]');
  process.exit(2);
}
const revisions = JSON.parse(await readFile(join(root, 'content/translation-revisions.json'), 'utf8'));
const pages = new Map();
const hash = (s) => createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex');
for await (const path of files(join(root, 'content/docs'))) {
  const identity = contentIdentity(path);
  if (!identity || identity.extension !== 'mdx' || !permitsPublication(identity.locale, identity.id)) continue;
  const text = await readFile(join(root, 'content/docs', path), 'utf8');
  const parsed = parsePage(text, path, () => {});
  if (!parsed) { console.error(`Invalid source metadata: ${path}`); process.exit(2); }
  if (parsed.data.publication === 'public') pages.set(`${identity.locale}:${identity.id}`, { path, text, hash: hash(text) });
}
const signatures = (text) => ({
  headings: [...text.matchAll(/^#{1,6}\s+.+$/gm)].map(([x]) => x),
  links: [...text.matchAll(/!?\[[^\]]*\]\([^)]*\)/g)].map(([x]) => x),
  code: [...text.matchAll(/```[\s\S]*?```|`+[^`\n]+`+/g)].map(([x]) => x),
  anchors: [...text.matchAll(/\[#([^\]]+)\]|\bid=["']([^"']+)["']/g)].map(([x]) => x),
});
function sections(text) {
  const headings = [];
  let fence = null;
  for (const match of text.matchAll(/^.*(?:\n|$)/gm)) {
    if (!match[0]) continue;
    const line = match[0].replace(/\r?\n$/, '');
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = null;
      continue;
    }
    const heading = !fence && /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) headings.push({ 2: heading[2], index: match.index });
  }
  const preamble = text.slice(0, headings[0]?.index ?? text.length);
  const result = [];
  const seen = new Set();
  let ambiguous = false;
  for (const [index, heading] of headings.entries()) {
    const id = /\[#([^\]]+)\]\s*$/.exec(heading[2])?.[1];
    if (!id || seen.has(id)) { ambiguous = true; continue; }
    seen.add(id);
    const end = headings[index + 1]?.index ?? text.length;
    result.push({ id, hash: hash(text.slice(heading.index, end)) });
  }
  return { result, ambiguous, preamble: hash(preamble) };
}
function compareSections(oldText, newText) {
  const old = sections(oldText), current = sections(newText);
  const before = new Map(old.result.map((entry) => [entry.id, entry.hash]));
  const after = new Map(current.result.map((entry) => [entry.id, entry.hash]));
  const oldOrder = [...before.keys()].filter((id) => after.has(id));
  const newOrder = [...after.keys()].filter((id) => before.has(id));
  return {
    ambiguous: old.ambiguous || current.ambiguous,
    preambleChanged: old.preamble !== current.preamble,
    added: [...after.keys()].filter((id) => !before.has(id)),
    removed: [...before.keys()].filter((id) => !after.has(id)),
    changed: [...after.keys()].filter((id) => before.has(id) && before.get(id) !== after.get(id)),
    reordered: JSON.stringify(oldOrder) !== JSON.stringify(newOrder),
  };
}
const ids = new Set([...pages.keys()].filter((key) => key.startsWith('en:')).map((key) => key.slice(3)));
for (const locale of publishedLocales.filter((x) => x !== 'en')) {
  for (const id of Object.keys(revisions[locale] ?? {})) ids.add(id);
  for (const key of pages.keys()) if (key.startsWith(`${locale}:`)) ids.add(key.slice(locale.length + 1));
}
if (selectedPage && !ids.has(selectedPage)) { console.error(`Unknown page: ${selectedPage}`); process.exit(2); }
const oldSourceRoot = value('--old-source') ? resolve(value('--old-source')) : resolve(root, '.phase06-evidence/pre-helium-checkpoint/content/docs');
const results = [];
for (const locale of publishedLocales.filter((x) => x !== 'en' && (!selectedLocale || x === selectedLocale))) {
 for (const id of [...ids].sort()) {
  if (selectedPage && id !== selectedPage) continue;
  const source = pages.get(`en:${id}`), target = pages.get(`${locale}:${id}`), review = revisions[locale]?.[id];
  const changes = [];
  if (!source) changes.push('missing-source');
  if (!target) changes.push('missing-target');
  if (!review) changes.push('missing-review-record');
  if (source && review && source.hash !== review.source) changes.push('source-changed');
  if (target && review && target.hash !== review.translation) changes.push('target-changed');
  let detail = null, sectionChanges = null;
  if (source && review && changes.includes('source-changed')) {
   try {
    const old = await readFile(resolve(oldSourceRoot, source.path), 'utf8');
    if (hash(old) === review.source) {
      const a = signatures(old), b = signatures(source.text);
      sectionChanges = compareSections(old, source.text);
      detail = Object.fromEntries(Object.keys(a).map((key) => [key, JSON.stringify(a[key]) !== JSON.stringify(b[key])]));
    }
   } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (changes.length) results.push({ locale, id, changes, sourceHash: source?.hash ?? null, translationHash: target?.hash ?? null, provenance: review?.provenance ?? null, reviewer: review?.reviewer ?? null, structuralChanges: detail, sectionChanges, oldSource: detail ? 'verified' : 'unavailable-or-not-required' });
 }
}
if (args.includes('--json')) console.log(JSON.stringify({ version: 1, results }, null, 2));
else if (!results.length) console.log('No page-level drift detected.');
else for (const row of results) console.log(`${row.locale}/${row.id}: ${row.changes.join(', ')}; provenance=${row.provenance ?? 'unrecorded'}; old source=${row.oldSource}${row.structuralChanges ? `; structural=${Object.entries(row.structuralChanges).filter(([, changed]) => changed).map(([kind]) => kind).join(',') || 'none'}; sections=${JSON.stringify(row.sectionChanges)}` : ''}`);
if (results.length) process.exitCode = 1;
