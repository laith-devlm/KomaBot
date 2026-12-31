import { createProcessor } from '@mdx-js/mdx';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { remarkGfm, remarkHeading } from 'fumadocs-core/mdx-plugins';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { parseDocument } from 'yaml';
import { isDocsPath, docsRoute, files, locales, localFile, localUrl, nonempty, record, servicePaths, slugSegment, walk } from './docs-paths.mjs';
import { completeLocales, defaultLocale, localeRegistry } from '../lib/locales.mjs';
import { contentIdentity, permitsPublication, pilotPageIds } from '../lib/publication.mjs';
import { validateScreenshots } from './validate-screenshots.mjs';

const publication = new Set(['public', 'draft', 'gated']);
const processor = createProcessor({ remarkPlugins: [remarkGfm] });
const addHeadingIds = remarkHeading();

function linkLabel(node) {
  let value = '';
  walk(node, (child) => { if (child.type === 'text' || child.type === 'inlineCode') value += child.value; });
  return value.trim();
}

function reportSchema(label, schema, data, report, extra = []) {
  const result = schema.safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) report(label, `${issue.path.join('.') || 'schema'}: ${issue.message}`);
  }
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(schema.shape, key) && !extra.includes(key)) report(label, `unknown field ${key}`);
  }
}

function analyzeBody(body, offset, file, report) {
  if (body.includes('\\.komabot')) report(file, 'use the literal .komabot path without an escape');
  const anchors = new Set();
  const explicitAnchors = [];
  const links = [];
  const screenshots = [];
  const examples = [];
  const identifiers = [];
  const references = [];
  const definitions = new Map();
  const tree = processor.parse(body);
  walk(tree, (node) => {
    const last = node.type === 'heading' && node.children.at(-1);
    const anchor = last?.type === 'text' && /\[#([^\]]+)\]\s*$/.exec(last.value);
    if (anchor) explicitAnchors.push(anchor[1]);
  });
  addHeadingIds(tree, { data: {} });
  walk(tree, (node) => {
    const label = `${file}:${offset + (node.position?.start.line ?? 1)}`;
    const addAnchor = (id) => {
      if (!id) report(label, 'empty anchor');
      else if (anchors.has(id)) report(label, `duplicate anchor #${id}`);
      else anchors.add(id);
    };
    if (node.type === 'heading') addAnchor(node.data?.hProperties?.id);
    if (node.type === 'code') examples.push([node.lang, node.value.replace(/\r\n/g, '\n').trim()]);
    if (node.type === 'inlineCode') identifiers.push(node.value);
    if (node.type === 'link' || node.type === 'image') links.push({ label, href: node.url, image: node.type === 'image', text: linkLabel(node) });
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === 'linkReference' || node.type === 'imageReference') {
      references.push({ label, identifier: node.identifier, image: node.type === 'imageReference', text: linkLabel(node) });
    }
    if (!node.type.startsWith('mdxJsx')) return;
    const props = node.attributes?.filter((attr) => attr.type === 'mdxJsxAttribute') ?? [];
    const get = (name) => props.find((attr) => attr.name === name)?.value;
    if (node.name === 'ProductScreenshot') {
      const id = get('id');
      if (typeof id !== 'string' || !slugSegment.test(id)) report(label, 'ProductScreenshot requires a literal kebab-case id');
      else screenshots.push({ id, label });
      if (!nonempty(get('alt'))) report(label, 'ProductScreenshot requires literal localized alt text');
    } else if (typeof get('id') === 'string') addAnchor(get('id'));
    for (const prop of props.filter(({ name }) => name === 'href' || name === 'src')) {
      if (typeof prop.value !== 'string') report(label, `${prop.name} must be a literal URL in docs content`);
      else links.push({ label, href: prop.value, image: prop.name === 'src' });
    }
  });
  for (const { label, identifier, image, text } of references) {
    if (definitions.has(identifier)) links.push({ label, image, text, href: definitions.get(identifier) });
  }
  return { anchors, explicitAnchors: explicitAnchors.sort(), links, screenshots, examples, identifiers: identifiers.sort() };
}

export function parsePage(text, file, report) {
  const raw = text.replace(/^\uFEFF/, '');
  const match = /^---[\t ]*\r?\n([\s\S]*?)\r?\n---[\t ]*(?:\r?\n|$)/.exec(raw);
  if (!match) {
    report(file, 'missing YAML frontmatter');
    return null;
  }
  const yaml = parseDocument(match[1], { uniqueKeys: true });
  for (const problem of [...yaml.errors, ...yaml.warnings]) report(file, problem.message.split('\n')[0]);
  const data = yaml.errors.length === 0 ? yaml.toJS() : null;
  if (!record(data)) {
    report(file, 'frontmatter must be a YAML mapping');
    return null;
  }
  reportSchema(file, pageSchema, data, report, ['publication']);
  for (const field of ['title', 'description']) {
    if (!nonempty(data[field]) || /\r|\n/.test(data[field])) report(file, `${field} must be a nonempty single-line string`);
  }
  if (!publication.has(data.publication)) report(file, 'publication must be public, draft, or gated');
  const body = raw.slice(match[0].length);
  if (data.publication === 'public' && !body.trim()) report(file, 'public page body is empty');
  return { data, ...analyzeBody(body, match[0].split('\n').length - 1, file, report) };
}

function mapOfItems(items, key) {
  const result = new Map();
  for (const item of items) {
    const list = result.get(key(item)) ?? [];
    list.push(item);
    result.set(key(item), list);
  }
  return result;
}

const catalogNavigation = /^external:\[ExternalLink\]\[[^\]\s][^\]]*\]\((https:\/\/komabot\.com\/teams\/)\)$/;

function validateNavigation(metas, published, report) {
  const expected = new Map();
  for (const page of published) {
    const path = page.id.split('/');
    for (const [index, entry] of path.entries()) {
      const directory = path.slice(0, index).join('/');
      const key = `${page.locale}:${directory}`;
      const entries = expected.get(key) ?? new Set();
      if (entry !== 'index' || directory === '') entries.add(entry);
      expected.set(key, entries);
    }
  }
  for (const [key, entries] of expected) {
    const [locale, directory] = key.split(':');
    const label = [directory, locale === defaultLocale ? 'meta.json' : `meta.${locale}.json`].filter(Boolean).join('/');
    const meta = metas.get(key);
    if (!meta) {
      report(label, 'missing localized navigation metadata');
      continue;
    }
    if (!nonempty(meta.title)) report(label, 'navigation title is required');
    const used = new Set();
    const required = new Set(entries);
    if (typeof meta.pagesIndex === 'string') {
      const id = [directory, meta.pagesIndex].filter(Boolean).join('/');
      if (!published.some((page) => page.locale === locale && page.id === id)) report(label, `pagesIndex ${meta.pagesIndex} is not a published page`);
      else if (directory !== '') required.delete(meta.pagesIndex);
    }
    if (!Array.isArray(meta.pages)) {
      report(label, 'pages must explicitly order the published navigation items');
      continue;
    }
    const navigationKey = (entry) => directory === 'use-cases' && typeof entry === 'string'
      ? (catalogNavigation.exec(entry)?.[1] ?? entry)
      : entry;
    for (const entry of meta.pages) {
      if (typeof entry === 'string' && /^---.*---$/.test(entry)) continue;
      const key = navigationKey(entry);
      if (key !== entry) {
        if (used.has(key)) report(label, `duplicate navigation entry ${key}`);
        used.add(key);
        continue;
      }
      if (directory !== '' && entry === 'index' && published.some((page) => page.locale === locale && page.id === `${directory}/index`)) {
        if (used.has(entry)) report(label, `duplicate navigation entry ${entry}`);
        used.add(entry);
        continue;
      }
      if (!entries.has(entry)) report(label, `unknown or unpublished navigation entry ${JSON.stringify(entry)}`);
      if (used.has(entry)) report(label, `duplicate navigation entry ${JSON.stringify(entry)}`);
      used.add(entry);
    }
    for (const entry of required) if (!used.has(entry)) report(label, `missing navigation entry ${entry}`);
    const canonical = metas.get(`${defaultLocale}:${directory}`);
    if (locale !== defaultLocale && Array.isArray(canonical?.pages)) {
      const separator = (entry) => typeof entry === 'string' && /^---.*---$/.test(entry);
      const preview = localeRegistry[locale].status === 'preview';
      const ordered = preview ? canonical.pages.filter((entry) => used.has(navigationKey(entry))) : canonical.pages;
      const signature = (pages) => JSON.stringify(pages.map((entry) => separator(entry) ? '---' : navigationKey(entry)));
      if (signature(meta.pages) !== signature(ordered) || (meta.pagesIndex ?? null) !== (canonical.pagesIndex ?? null) ||
        Boolean(meta.root) !== Boolean(canonical.root)) report(label, 'navigation order or folder index differs from the English tree');
    }
  }
}

async function validateLinks(page, publicRoutes, publicDir, report) {
  for (const { href, image, label, text } of page.links) {
    try {
      const target = localUrl(href, page.route);
      if (!target) continue;
      const { pathname, anchor } = target;
      if (/\.mdx?$/i.test(pathname) && !pathname.startsWith('/llms.mdx/')) {
        report(label, `${href}: link to the canonical URL without a Markdown source extension`);
        continue;
      }
      if (isDocsPath(pathname)) {
        const other = publicRoutes.get(pathname);
        if (image) report(label, `${href}: expected an image asset, not a docs route`);
        else if (!other) report(label, `${href}: no published canonical page at ${pathname}`);
        else {
          if (other.locale !== page.locale) {
            const { status, fallbackSuffix } = localeRegistry[page.locale];
            const counterpart = publicRoutes.get(docsRoute(page.locale, other.id));
            if (status !== 'preview' || other.locale !== defaultLocale || counterpart || !fallbackSuffix || !text?.endsWith(fallbackSuffix)) {
              report(label, `${href}: use the published ${page.locale} page or an explicitly labeled English fallback`);
            }
          }
          if (anchor && !other.anchors.has(anchor)) report(label, `${href}: anchor #${anchor} is missing at ${pathname}`);
        }
      } else if (!servicePaths.has(pathname) && !await localFile(publicDir, pathname.slice(1))) {
        report(label, `${href}: no local public asset or docs route at ${pathname}`);
      }
    } catch (error) {
      report(label, `${href}: ${error.message}`);
    }
  }
}

const externalUrls = (page) => [...new Set(page.links.map(({ href }) => href).filter((href) => /^https?:/i.test(href ?? '')))].sort();

export function translationRecordIssues({ locale, id, canonical, translation, review, history, exception }) {
  const issues = [];
  const missing = canonical.identifiers.filter((token) => !translation.identifiers.includes(token));
  const extra = translation.identifiers.filter((token) => !canonical.identifiers.includes(token));
  if (missing.length) issues.push(`inline code missing from the translation: ${missing.join(', ')}`);
  const allowed = Array.isArray(exception?.extraIdentifiers) ? exception.extraIdentifiers : [];
  if (JSON.stringify([...extra].sort()) !== JSON.stringify([...allowed].sort())) {
    issues.push(`undocumented extra inline code: ${extra.filter((token) => !allowed.includes(token)).join(', ') || 'exception list does not match'}`);
  } else if (extra.length && !nonempty(exception?.reason)) {
    issues.push('extra inline code needs a documented reason');
  }
  if (JSON.stringify(translation.explicitAnchors) !== JSON.stringify(canonical.explicitAnchors)) {
    issues.push('explicit heading IDs differ from the canonical English page');
  }
  if (JSON.stringify(externalUrls(translation)) !== JSON.stringify(externalUrls(canonical))) {
    issues.push('external destinations differ from the canonical English page');
  }
  if (!record(review) || review.source !== canonical.sourceHash || review.translation !== translation.sourceHash || !nonempty(review.reviewer)) {
    issues.push('translation or English source differs from the review record');
    return issues;
  }
  const prior = record(history) && history.source === review.source && history.translation === review.translation && history.reviewer === review.reviewer;
  if (review.provenance === 'independent') {
    if (!prior) issues.push(`${id}: independent provenance requires a matching historical digest`);
  } else if (review.provenance === 'self-review') {
    const allowedSelfReviewers = new Set(['xAI Grok 4.7', 'Gemini Helium (High)', 'OpenAI GPT-6.2 Sol']);
    if (!allowedSelfReviewers.has(review.reviewer)) issues.push('self-review must name a documented AI self-reviewer');
    if (prior && !allowedSelfReviewers.has(history.reviewer)) issues.push('a matching historical review must keep its original provenance');
  } else if (review.provenance === 'human') {
    if (!prior || history.reviewType !== 'human' || !nonempty(history.evidence)) issues.push('human review requires matching historical digests, reviewer and documented evidence');
  } else if (review.provenance === 'legacy') {
    if (locale !== 'ar') issues.push('legacy provenance is only for the Phase 04 Arabic corpus');
    if (!review.reviewer.includes('Phase 04')) issues.push('legacy provenance must identify the Phase 04 Arabic corpus');
  } else issues.push('revision provenance must be independent, human, self-review, or legacy');
  return issues;
}

export async function validateContent(appDir, { report, warn }) {
  const contentDir = resolve(appDir, 'content/docs');
  const publicDir = resolve(appDir, 'public');
  const pages = [];
  const metas = new Map();
  for await (const file of files(contentDir)) {
    if (!/\.(md|mdx|json)$/i.test(file)) continue;
    const parsed = contentIdentity(file);
    if (!parsed || !parsed.id.split('/').every((part) => slugSegment.test(part))) {
      report(file, 'use kebab-case slugs and a recognized locale suffix (omit it for English)');
      continue;
    }
    const { id, locale, extension } = parsed;
    const parts = id.split('/');
    const name = parts.pop();
    try {
      const text = await readFile(resolve(contentDir, file), 'utf8');
      if (extension === 'json') {
        if (name !== 'meta') throw new Error('expected a navigation file named meta.json or meta.ar.json');
        const data = JSON.parse(text);
        if (!record(data)) throw new Error('navigation metadata must be a JSON object');
        reportSchema(file, metaSchema, data, report);
        metas.set(`${locale}:${parts.join('/')}`, data);
      } else {
        if (name === 'index' && parts.includes('index')) throw new Error('index is reserved for a directory landing page');
        const page = parsePage(text, file, report);
        if (page) {
          if (page.data.publication === 'public' && !permitsPublication(locale, id)) report(file, 'page is outside its locale publication inventory');
          const sourceHash = createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
          pages.push({ ...page, file, locale, id, sourceHash, route: docsRoute(locale, id) });
        }
      }
    } catch (error) {
      report(file, error.message);
    }
  }

  const published = pages.filter(({ data, locale, id }) => data.publication === 'public' && permitsPublication(locale, id));
  const previews = locales.filter((key) => localeRegistry[key].status === 'preview');
  const readInventory = async (name) => {
    try {
      return JSON.parse(await readFile(resolve(appDir, 'content', `${name}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  };
  const revisions = await readInventory('translation-revisions');
  const history = await readInventory('translation-review-history');
  const exceptions = await readInventory('translation-exceptions');
  for (const [id, pair] of mapOfItems(published, ({ id }) => id)) {
    for (const locale of completeLocales) {
      if (!pair.some((page) => page.locale === locale)) report(id, `published page requires an explicit public ${locale} counterpart`);
    }
    const canonical = pair.find((page) => page.locale === defaultLocale);
    if (!canonical) continue;
    for (const translation of pair.filter((page) => page !== canonical)) {
      const reviewed = completeLocales.includes(translation.locale) || previews.includes(translation.locale);
      if (reviewed) {
        for (const issue of translationRecordIssues({
          locale: translation.locale,
          id,
          canonical,
          translation,
          review: revisions[translation.locale]?.[id],
          history: history[translation.locale]?.[id],
          exception: exceptions[translation.locale]?.[id],
        })) report(translation.file, issue);
      }
      if (JSON.stringify(canonical.examples) !== JSON.stringify(translation.examples)) {
        report(translation.file, 'fenced examples differ from the canonical English page');
      }
      if (canonical.screenshots.map(({ id }) => id).join() !== translation.screenshots.map(({ id }) => id).join()) {
        report(translation.file, 'screenshot references differ from the canonical English page');
      }
    }
  }
  for (const locale of previews) {
    for (const id of pilotPageIds) {
      if (!published.some((page) => page.locale === locale && page.id === id)) report(`${locale}:${id}`, 'missing pilot translation');
    }
  }
  for (const [route, entries] of mapOfItems(pages, ({ route }) => route)) {
    if (entries.length > 1) report(route, `duplicate source routes: ${entries.map(({ file }) => file).join(', ')}`);
  }
  const publicRoutes = new Map(published.map((page) => [page.route, page]));
  for (const locale of locales) {
    const route = docsRoute(locale, 'index');
    if (!publicRoutes.has(route)) report(route, 'missing public locale landing page');
  }
  validateNavigation(metas, published, report);
  for (const page of published) await validateLinks(page, publicRoutes, publicDir, report);
  const captures = await validateScreenshots(published, publicDir, { report, warn }, await readInventory('screenshot-fallbacks'));
  return { publicRoutes, captures };
}
