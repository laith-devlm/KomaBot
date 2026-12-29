import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { docsRoute } from '../lib/locales.mjs';
import { validateContent, translationRecordIssues } from './validate-content.mjs';

const args = process.argv.slice(2);
const value = (flag) => { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; };
const root = value('--root') ? resolve(value('--root')) : fileURLToPath(new URL('../', import.meta.url));
const locale = value('--locale'), id = value('--page'), reviewer = value('--reviewer');
const provenance = value('--provenance'), expectedSource = value('--source-sha256'), expectedTarget = value('--translation-sha256');
const validDigest = (digest) => /^[0-9a-f]{64}$/.test(digest ?? '');
if (!locale || locale === 'en' || !id || !reviewer || !['self-review', 'independent', 'human'].includes(provenance) ||
    !validDigest(expectedSource) || !validDigest(expectedTarget) || !args.includes('--confirm-reviewed')) {
  console.error('Requires --locale, --page, --reviewer, --provenance self-review|independent|human, --source-sha256, --translation-sha256 and --confirm-reviewed. The caller must have completed the stated review.');
  process.exit(2);
}
const issues = [];
const { publicRoutes } = await validateContent(root, { report: (file, message) => issues.push({ file, message }), warn: () => {} });
const source = publicRoutes.get(docsRoute('en', id)), target = publicRoutes.get(docsRoute(locale, id));
if (!source || !target || source.sourceHash !== expectedSource || target.sourceHash !== expectedTarget) throw new Error('Selected published pages do not match the reviewed digests.');
const remaining = issues.filter((issue) => issue.message !== 'translation or English source differs from the review record');
if (remaining.length) throw new Error(`Content validation must pass apart from stale review records: ${JSON.stringify(remaining)}`);
const revisionsPath = join(root, 'content/translation-revisions.json');
const original = await readFile(revisionsPath, 'utf8');
const revisions = JSON.parse(original);
const history = JSON.parse(await readFile(join(root, 'content/translation-review-history.json'), 'utf8'));
const exceptions = JSON.parse(await readFile(join(root, 'content/translation-exceptions.json'), 'utf8'));
const previous = revisions[locale]?.[id];
if (!previous) throw new Error('A pre-existing selected record is required.');
const review = { source: expectedSource, translation: expectedTarget, reviewer, provenance };
if (['independent', 'human'].includes(previous.provenance) && JSON.stringify(previous) !== JSON.stringify(review) && !args.includes('--replace-independent')) {
  throw new Error('Replacing a prior independent or human review needs explicit --replace-independent; historical records remain intact.');
}
const reviewIssues = translationRecordIssues({ locale, id, canonical: source, translation: target, review, history: history[locale]?.[id], exception: exceptions[locale]?.[id] });
if (reviewIssues.length) throw new Error(`Review record rejected: ${reviewIssues.join('; ')}`);
if (JSON.stringify(previous) === JSON.stringify(review)) { console.log('Selected review record is already current.'); process.exit(0); }
const digest = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
if ((await readFile(revisionsPath, 'utf8')) !== original || digest(await readFile(join(root, 'content/docs', source.file), 'utf8')) !== expectedSource ||
    digest(await readFile(join(root, 'content/docs', target.file), 'utf8')) !== expectedTarget) throw new Error('Input changed during validation; nothing written.');
revisions[locale][id] = review;
const temporary = `${revisionsPath}.${process.pid}.tmp`;
try {
  await writeFile(temporary, `${JSON.stringify(revisions, null, 2)}\n`, { flag: 'wx' });
  await rename(temporary, revisionsPath);
} finally { await rm(temporary, { force: true }); }
console.log(`Updated selected review record ${locale}/${id}; review history was not changed.`);
